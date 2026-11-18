package com.backseatmovies.player;

import io.netty.bootstrap.ServerBootstrap;
import io.netty.buffer.Unpooled;
import io.netty.channel.Channel;
import io.netty.channel.ChannelFuture;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelInitializer;
import io.netty.channel.SimpleChannelInboundHandler;
import io.netty.channel.group.ChannelGroup;
import io.netty.channel.group.DefaultChannelGroup;
import io.netty.channel.nio.NioEventLoopGroup;
import io.netty.channel.socket.SocketChannel;
import io.netty.channel.socket.nio.NioServerSocketChannel;
import io.netty.handler.codec.http.*;
import io.netty.handler.codec.http.websocketx.*;
import io.netty.handler.stream.ChunkedNioFile;
import io.netty.handler.stream.ChunkedWriteHandler;
import io.netty.handler.timeout.IdleStateEvent;
import io.netty.handler.timeout.IdleStateHandler;
import org.json.JSONObject;

import java.io.FileInputStream;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.LongSupplier;

/** Hosts the existing web player, room WebSocket and a single seekable movie. */
final class LocalHost implements AutoCloseable {
    static final class Asset {
        final String mime;
        final byte[] bytes;
        Asset(String mime, byte[] bytes) { this.mime = mime; this.bytes = bytes; }
    }

    private final NioEventLoopGroup loop = new NioEventLoopGroup(1);
    private final ChannelGroup clients = new DefaultChannelGroup(loop.next(), true);
    private final java.util.concurrent.ExecutorService streamWorker = new java.util.concurrent.ThreadPoolExecutor(
            8, 8, 0, TimeUnit.SECONDS, new java.util.concurrent.ArrayBlockingQueue<>(24));
    private final java.util.concurrent.ExecutorService reporter = new java.util.concurrent.ThreadPoolExecutor(
            1, 1, 0, TimeUnit.SECONDS, new java.util.concurrent.ArrayBlockingQueue<>(8),
            new java.util.concurrent.ThreadPoolExecutor.DiscardOldestPolicy());
    private final Map<String, Asset> assets;
    private final LocalRoom room;
    private Channel listener;

    LocalHost(MovieSource movie, Map<String, Asset> assets, LongSupplier clock) {
        this.assets = assets;
        room = new LocalRoom(clock, movie, reporter, streamWorker, loop.next());
    }

    int start(String bindAddress) throws IOException {
        ChannelFuture bound = new ServerBootstrap().group(loop)
                .channel(NioServerSocketChannel.class)
                .childHandler(new ChannelInitializer<SocketChannel>() {
                    @Override protected void initChannel(SocketChannel channel) {
                        if (clients.size() >= 24 || !isLan(channel.remoteAddress().getAddress())) {
                            channel.close();
                            return;
                        }
                        clients.add(channel);
                        channel.pipeline().addLast(new IdleStateHandler(0, 0, 15));
                        channel.pipeline().addLast(new HttpServerCodec(4096, 8192, 8192));
                        channel.pipeline().addLast(new HttpObjectAggregator(0));
                        channel.pipeline().addLast(new ChunkedWriteHandler());
                        channel.pipeline().addLast(new HttpHandler());
                    }
                }).bind(bindAddress, 0).awaitUninterruptibly();
        if (!bound.isSuccess()) {
            close();
            throw new IOException("Could not start the local host.", bound.cause());
        }
        listener = bound.channel();
        loop.next().scheduleAtFixedRate(room::sweep, 2, 2, TimeUnit.SECONDS);
        return ((InetSocketAddress) listener.localAddress()).getPort();
    }

    java.util.concurrent.Future<?> replaceMovie(MovieSource replacement) {
        return loop.next().submit(() -> {
            room.replaceMovie(replacement);
            return null;
        });
    }

    @Override public void close() {
        if (listener == null) {
            streamWorker.shutdown();
            reporter.shutdown();
            loop.shutdownGracefully(0, 2, TimeUnit.SECONDS);
            return;
        }
        Channel active = listener;
        listener = null;
        active.eventLoop().execute(() -> {
            active.close();
            room.end();
            reporter.shutdown();
            // Let queued room-ended WebSocket frames flush before closing sockets.
            active.eventLoop().schedule(() -> {
                clients.close().addListener(future -> streamWorker.shutdown());
                loop.shutdownGracefully(0, 2, TimeUnit.SECONDS);
            }, 200, TimeUnit.MILLISECONDS);
        });
    }

    String inviteCode() { return room.inviteCode(); }

    static boolean isLan(InetAddress address) {
        return address instanceof Inet4Address && (address.isLoopbackAddress()
                || address.isSiteLocalAddress() || address.isLinkLocalAddress());
    }

    private static String localAuthority(Channel channel) {
        InetSocketAddress address = (InetSocketAddress) channel.localAddress();
        return address.getAddress().getHostAddress() + ":" + address.getPort();
    }

    private final class HttpHandler extends SimpleChannelInboundHandler<FullHttpRequest> {
        private boolean handled;

        @Override protected void channelRead0(ChannelHandlerContext context, FullHttpRequest request) {
            if (handled) return;
            handled = true;
            String authority = localAuthority(context.channel());
            if (!authority.equals(request.headers().get(HttpHeaderNames.HOST))) {
                empty(context, HttpResponseStatus.FORBIDDEN);
                return;
            }
            if (HttpHeaderValues.WEBSOCKET.toString().equalsIgnoreCase(request.headers().get(HttpHeaderNames.UPGRADE))) {
                upgrade(context, request, authority);
                return;
            }
            if (!request.method().equals(HttpMethod.GET) && !request.method().equals(HttpMethod.HEAD)) {
                empty(context, HttpResponseStatus.METHOD_NOT_ALLOWED);
                return;
            }
            String path = new QueryStringDecoder(request.uri()).path();
            boolean head = request.method().equals(HttpMethod.HEAD);
            if (path.startsWith("/stream/")) {
                int hlsIndex = path.indexOf("/hls/");
                MovieSource movie = room.streamSource(hlsIndex < 0 ? path : path.substring(0, hlsIndex));
                if (movie instanceof PlexHls hls && hlsIndex >= 0)
                    serveHls(context, hls, path.substring(hlsIndex + 5), head);
                else if (movie != null && !(movie instanceof PlexHls) && hlsIndex < 0)
                    serveMovie(context, movie, request.headers().get(HttpHeaderNames.RANGE), head);
                else empty(context, HttpResponseStatus.NOT_FOUND);
                return;
            }
            Asset asset = assets.get("/".equals(path) ? "/index.html" : path);
            if (asset == null) {
                empty(context, HttpResponseStatus.NOT_FOUND);
                return;
            }
            FullHttpResponse response = new DefaultFullHttpResponse(HttpVersion.HTTP_1_1, HttpResponseStatus.OK,
                    head ? Unpooled.EMPTY_BUFFER : Unpooled.wrappedBuffer(asset.bytes));
            headers(response, asset.mime, asset.bytes.length);
            context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
        }

        private void upgrade(ChannelHandlerContext context, FullHttpRequest request, String authority) {
            if (!"/".equals(request.uri()) || !request.method().equals(HttpMethod.GET)
                    || !("http://" + authority).equals(request.headers().get(HttpHeaderNames.ORIGIN))) {
                empty(context, HttpResponseStatus.FORBIDDEN);
                return;
            }
            WebSocketServerHandshaker handshaker = new WebSocketServerHandshakerFactory(
                    "ws://" + authority, null, false, 16384).newHandshaker(request);
            if (handshaker == null) {
                WebSocketServerHandshakerFactory.sendUnsupportedVersionResponse(context.channel())
                        .addListener(ChannelFutureListener.CLOSE);
                return;
            }
            RoomSocket socket = new RoomSocket(context.channel(), handshaker);
            handshaker.handshake(context.channel(), request).addListener(ChannelFutureListener.CLOSE_ON_FAILURE);
            context.pipeline().replace(this, "room", socket);
        }

        @Override public void userEventTriggered(ChannelHandlerContext context, Object event) {
            if (event instanceof IdleStateEvent) context.close();
            else context.fireUserEventTriggered(event);
        }

        @Override public void exceptionCaught(ChannelHandlerContext context, Throwable error) { context.close(); }
    }

    private final class RoomSocket extends SimpleChannelInboundHandler<WebSocketFrame> implements LocalRoom.Peer {
        private final Channel channel;
        private final WebSocketServerHandshaker handshaker;
        private final LocalRoom.Connection connection;
        private long lastRead = System.nanoTime();

        RoomSocket(Channel channel, WebSocketServerHandshaker handshaker) {
            this.channel = channel;
            this.handshaker = handshaker;
            connection = room.connect(this);
        }

        @Override protected void channelRead0(ChannelHandlerContext context, WebSocketFrame frame) {
            lastRead = System.nanoTime();
            if (frame instanceof TextWebSocketFrame && frame.isFinalFragment()) {
                connection.receive(((TextWebSocketFrame) frame).text());
            } else if (frame instanceof PingWebSocketFrame) {
                context.writeAndFlush(new PongWebSocketFrame(frame.content().retain()));
            } else if (frame instanceof CloseWebSocketFrame) {
                handshaker.close(channel, ((CloseWebSocketFrame) frame).retain());
            } else if (!(frame instanceof PongWebSocketFrame)) {
                context.close();
            }
        }

        @Override public void handlerAdded(ChannelHandlerContext context) {
            channel.pipeline().replace(IdleStateHandler.class, "roomIdle", new IdleStateHandler(10, 0, 0));
        }

        @Override public void channelInactive(ChannelHandlerContext context) {
            connection.disconnect();
            context.fireChannelInactive();
        }
        @Override public void userEventTriggered(ChannelHandlerContext context, Object event) {
            if (event instanceof IdleStateEvent && System.nanoTime() - lastRead >= TimeUnit.SECONDS.toNanos(9)) context.close();
            else context.fireUserEventTriggered(event);
        }
        @Override public void exceptionCaught(ChannelHandlerContext context, Throwable error) { context.close(); }
        @Override public void send(JSONObject message) {
            if (channel.isActive() && channel.isWritable()) channel.writeAndFlush(new TextWebSocketFrame(message.toString()));
            else channel.close();
        }
        @Override public void close() { channel.close(); }
        @Override public boolean isLocal() {
            return ((InetSocketAddress) channel.remoteAddress()).getAddress().isLoopbackAddress();
        }
    }

    private void serveHls(ChannelHandlerContext context, PlexHls movie, String key, boolean head) {
        if (!key.matches("movie\\.m3u8|[0-9]+(\\.m3u8)?")) {
            empty(context, HttpResponseStatus.NOT_FOUND);
            return;
        }
        try {
            streamWorker.execute(() -> {
                try {
                    PlexHls.Resource resource = movie.open(key);
                    if (resource == null) {
                        empty(context, HttpResponseStatus.NOT_FOUND);
                        return;
                    }
                    FullHttpResponse response = new DefaultFullHttpResponse(HttpVersion.HTTP_1_1, HttpResponseStatus.OK,
                            head ? Unpooled.EMPTY_BUFFER : Unpooled.wrappedBuffer(resource.data()));
                    headers(response, resource.type(), resource.data().length);
                    context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
                } catch (IOException error) {
                    empty(context, HttpResponseStatus.BAD_GATEWAY);
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException busy) {
            empty(context, HttpResponseStatus.SERVICE_UNAVAILABLE);
        }
    }

    private void serveMovie(ChannelHandlerContext context, MovieSource movie, String rangeHeader, boolean head) {
        MovieRange range = MovieRange.parse(rangeHeader, movie.size());
        if (range == null) {
            FullHttpResponse response = new DefaultFullHttpResponse(HttpVersion.HTTP_1_1,
                    HttpResponseStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
            headers(response, movie.mimeType(), 0);
            response.headers().set(HttpHeaderNames.CONTENT_RANGE, "bytes */" + movie.size());
            context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
            return;
        }
        HttpResponseStatus status = range.partial ? HttpResponseStatus.PARTIAL_CONTENT : HttpResponseStatus.OK;
        HttpResponse response = head ? new DefaultFullHttpResponse(HttpVersion.HTTP_1_1, status)
                : new DefaultHttpResponse(HttpVersion.HTTP_1_1, status);
        headers(response, movie.mimeType(), range.length);
        response.headers().set(HttpHeaderNames.ACCEPT_RANGES, "bytes");
        if (range.partial) response.headers().set(HttpHeaderNames.CONTENT_RANGE,
                "bytes " + range.start + "-" + (range.start + range.length - 1) + "/" + movie.size());
        if (head) {
            context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
            return;
        }
        if (movie instanceof PlexMovie remote) {
            context.write(response);
            context.writeAndFlush(new HttpChunkedInput(new RemoteMovieChunks(context, remote, range, streamWorker)))
                    .addListener(ChannelFutureListener.CLOSE);
            return;
        }
        try {
            FileInputStream input = movie.open();
            ChunkedNioFile chunks;
            try {
                chunks = new ChunkedNioFile(input.getChannel(), range.start, range.length, 65536);
            } catch (IOException error) {
                input.close();
                throw error;
            }
            context.write(response);
            context.writeAndFlush(new HttpChunkedInput(chunks)).addListener(future -> {
                try { input.close(); } catch (IOException ignored) { }
                context.close();
            });
        } catch (IOException | SecurityException failure) {
            empty(context, HttpResponseStatus.CONFLICT);
        }
    }

    private static void headers(HttpResponse response, String type, long length) {
        response.headers().set(HttpHeaderNames.CONTENT_TYPE, type);
        response.headers().set(HttpHeaderNames.CONTENT_LENGTH, length);
        response.headers().set(HttpHeaderNames.CONNECTION, HttpHeaderValues.CLOSE);
        response.headers().set(HttpHeaderNames.CACHE_CONTROL, "private, no-store");
        response.headers().set("X-Content-Type-Options", "nosniff");
        response.headers().set("Referrer-Policy", "no-referrer");
    }

    private static void empty(ChannelHandlerContext context, HttpResponseStatus status) {
        FullHttpResponse response = new DefaultFullHttpResponse(HttpVersion.HTTP_1_1, status);
        headers(response, "text/plain", 0);
        context.writeAndFlush(response).addListener(ChannelFutureListener.CLOSE);
    }
}

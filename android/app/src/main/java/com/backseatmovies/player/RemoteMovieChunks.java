package com.backseatmovies.player;

import io.netty.buffer.ByteBuf;
import io.netty.buffer.ByteBufAllocator;
import io.netty.channel.ChannelHandlerContext;
import io.netty.handler.stream.ChunkedInput;
import io.netty.handler.stream.ChunkedWriteHandler;

import java.io.InputStream;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

final class RemoteMovieChunks implements ChunkedInput<ByteBuf> {
    private final ChannelHandlerContext context;
    private final PlexMovie movie;
    private final MovieRange range;
    private final Executor worker;
    private InputStream input;
    private byte[] ready;
    private long sent;
    private Exception failure;
    private boolean reading;
    private volatile boolean closed;

    RemoteMovieChunks(ChannelHandlerContext context, PlexMovie movie, MovieRange range, Executor worker) {
        this.context = context;
        this.movie = movie;
        this.range = range;
        this.worker = worker;
    }

    @Override public boolean isEndOfInput() {
        return closed || sent == range.length;
    }

    @Override public long length() { return range.length; }
    @Override public long progress() { return sent; }

    @Override public void close() {
        closed = true;
        if (!reading) {
            try { worker.execute(this::closeInput); }
            catch (RejectedExecutionException ignored) { closeInput(); }
        }
    }

    private void closeInput() {
        if (input != null) {
            try { input.close(); } catch (Exception ignored) { }
            input = null;
        }
    }

    @Override public ByteBuf readChunk(ChannelHandlerContext ctx) throws Exception {
        return readChunk(ctx.alloc());
    }

    @Override public ByteBuf readChunk(ByteBufAllocator allocator) throws Exception {
        if (failure != null) throw failure;
        if (isEndOfInput()) return null;
        if (ready != null) {
            byte[] bytes = ready;
            ready = null;
            sent += bytes.length;
            return allocator.buffer(bytes.length).writeBytes(bytes);
        }
        if (!reading) {
            reading = true;
            int count = (int) Math.min(65536, range.length - sent);
            try {
                worker.execute(() -> read(count));
            } catch (RejectedExecutionException busy) {
                reading = false;
                throw busy;
            }
        }
        return null;
    }

    private void read(int count) {
        byte[] bytes = null;
        Exception error = null;
        try {
            if (!closed) {
                if (input == null) input = movie.ranges().open(range.start, range.length);
                bytes = new byte[count];
                new java.io.DataInputStream(input).readFully(bytes);
            }
        } catch (Exception failure) {
            error = failure;
        }
        if (closed || error != null) closeInput();
        byte[] result = bytes;
        Exception problem = error;
        try {
            context.executor().execute(() -> {
                reading = false;
                if (closed) {
                    close();
                    return;
                }
                ready = result;
                failure = problem;
                context.pipeline().get(ChunkedWriteHandler.class).resumeTransfer();
            });
        } catch (RejectedExecutionException shutdown) {
            closeInput();
        }
    }
}

package com.backseatmovies.player;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.widget.ProgressBar;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class PlexPicker implements AutoCloseable {
    private final Activity activity;
    private final PlexCredentialStore credentials;
    private final File folder;
    private final Consumer<File> host;
    private final Consumer<File> remove;
    private final Consumer<MovieSource> hostStream;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private AlertDialog dialog;
    private PlexClient.Transfer transfer;
    private PlexClient.Transfer signIn;

    PlexPicker(Activity activity, File folder, Consumer<File> host, Consumer<File> remove, Consumer<MovieSource> hostStream) {
        this.activity = activity;
        credentials = new PlexCredentialStore(activity.getPreferences(Activity.MODE_PRIVATE));
        this.folder = folder;
        this.host = host;
        this.remove = remove;
        this.hostStream = hostStream;
    }

    void show() {
        File[] files = folder.listFiles(file -> file.isFile() && PlexClient.SAVED.matcher(file.getName()).matches());
        String[] choices;
        if (files == null || files.length == 0) {
            choices = new String[]{"Download from Plex"};
        } else {
            Arrays.sort(files, Comparator.comparing(File::getName, String.CASE_INSENSITIVE_ORDER));
            choices = new String[files.length + 1];
            choices[0] = "Download from Plex";
            for (int index = 0; index < files.length; index++) {
                choices[index + 1] = files[index].getName().replaceFirst(" - [a-f0-9-]{36}\\.[a-z0-9]+$", "");
            }
        }
        AlertDialog.Builder menu = new AlertDialog.Builder(activity).setTitle("Plex movies")
                .setItems(choices, (window, which) -> {
                    if (which == 0) connect();
                    else {
                        File file = files[which - 1];
                        dialog = new AlertDialog.Builder(activity).setTitle(choices[which])
                                .setPositiveButton("Host movie", (notice, action) -> host.accept(file))
                                .setNeutralButton("Remove", (notice, action) -> confirmRemove(file))
                                .setNegativeButton("Back", (notice, action) -> show()).show();
                    }
                }).setNegativeButton("Close", null);
        if (credentials.read() != null) menu.setNeutralButton("Sign out", (window, choice) -> {
            credentials.clear();
            show();
        });
        dialog = menu.show();
    }

    private void confirmRemove(File file) {
        dialog = new AlertDialog.Builder(activity).setMessage("Remove this downloaded movie?")
                .setPositiveButton("Remove", (notice, action) -> remove.accept(file))
                .setNegativeButton("Back", (notice, action) -> show()).show();
    }

    private void connect() {
        var preferences = activity.getPreferences(Activity.MODE_PRIVATE);
        String clientId = preferences.getString("plex-client-id", null);
        if (clientId == null) {
            clientId = java.util.UUID.randomUUID().toString();
            preferences.edit().putString("plex-client-id", clientId).apply();
        }
        PlexAuth auth = new PlexAuth(clientId);
        PlexClient.Transfer attempt = new PlexClient.Transfer();
        signIn = attempt;
        String saved = credentials.read();
        AlertDialog prompt = new AlertDialog.Builder(activity).setTitle(saved == null ? "Sign in with Plex" : "Plex")
                .setMessage(saved == null ? "Opening Plex in your browser. Finish signing in, then return to Backseat Movies."
                        : "Loading your Plex servers…")
                .setNegativeButton("Cancel", (window, choice) -> attempt.cancel()).show();
        prompt.setOnCancelListener(window -> attempt.cancel());
        dialog = prompt;
        worker.execute(() -> {
            try {
                String token = saved;
                if (token == null) {
                    PlexAuth.Pin pin = auth.start();
                    activity.runOnUiThread(() -> {
                        if (!prompt.isShowing() || activity.isDestroyed()) return;
                        try {
                            activity.startActivity(new Intent(Intent.ACTION_VIEW, pin.page()));
                        } catch (android.content.ActivityNotFoundException error) {
                            attempt.cancel();
                            finish(prompt, "No browser could open Plex sign-in.");
                        }
                    });
                    token = auth.awaitToken(pin, attempt);
                }
                List<PlexAuth.Server> servers = auth.servers(token);
                String approvedToken = token;
                activity.runOnUiThread(() -> {
                    if (!prompt.isShowing() || activity.isDestroyed()) return;
                    prompt.dismiss();
                    signIn = null;
                    if (saved == null && !credentials.save(approvedToken))
                        android.widget.Toast.makeText(activity, "Secure storage is unavailable. Signed in for this run.",
                                android.widget.Toast.LENGTH_LONG).show();
                    showServers(servers);
                });
            } catch (PlexAuth.Expired expired) {
                activity.runOnUiThread(() -> {
                    if (!prompt.isShowing() || activity.isDestroyed()) return;
                    credentials.clear();
                    finish(prompt, expired.getMessage());
                });
            } catch (Exception error) {
                if (!attempt.cancelled()) {
                    finish(prompt, message(error, "Could not complete Plex sign-in. Check internet access."));
                }
            }
        });
    }

    private void showServers(List<PlexAuth.Server> servers) {
        if (servers.isEmpty()) {
            dialog = new AlertDialog.Builder(activity).setMessage("No Plex Media Servers are available to this account.")
                    .setPositiveButton("Back", (window, choice) -> show()).show();
            return;
        }
        dialog = new AlertDialog.Builder(activity).setTitle("Choose a Plex server")
                .setItems(servers.stream().map(PlexAuth.Server::title).toArray(String[]::new),
                        (window, choice) -> loadLibraries(servers, servers.get(choice)))
                .setNegativeButton("Back", (window, choice) -> show()).show();
    }

    private void loadLibraries(List<PlexAuth.Server> servers, PlexAuth.Server server) {
        AlertDialog loading = new AlertDialog.Builder(activity).setMessage("Loading Plex libraries…")
                .setNegativeButton("Cancel", (window, choice) -> showServers(servers)).show();
        dialog = loading;
        worker.execute(() -> {
            Exception failure = new IOException("No reachable connection to this Plex server.");
            for (PlexClient client : server.connections()) {
                try {
                    List<PlexClient.Item> libraries = client.libraries();
                    activity.runOnUiThread(() -> {
                        if (!loading.isShowing() || activity.isDestroyed()) return;
                        loading.dismiss();
                        if (libraries.isEmpty()) {
                            dialog = new AlertDialog.Builder(activity).setMessage("No personal movie libraries are available on this server.")
                                    .setPositiveButton("Back", (window, choice) -> showServers(servers)).show();
                        } else {
                            chooseLibrary(client, libraries, servers);
                        }
                    });
                    return;
                } catch (Exception error) {
                    failure = error;
                }
            }
            finish(loading, message(failure, "Could not reach this Plex server."));
        });
    }

    private void chooseLibrary(PlexClient client, List<PlexClient.Item> libraries, List<PlexAuth.Server> servers) {
        dialog = new AlertDialog.Builder(activity).setTitle("Plex movie libraries")
                .setItems(titles(libraries), (window, which) -> loadMovies(client, libraries.get(which), 0, java.util.Collections.emptyList()))
                .setNegativeButton("Back", (window, which) -> showServers(servers)).show();
    }

    private void loadMovies(PlexClient client, PlexClient.Item library, int offset, List<Integer> earlierPages) {
        AlertDialog loading = new AlertDialog.Builder(activity).setMessage("Loading Plex movies…")
                .setNegativeButton("Cancel", null).show();
        dialog = loading;
        worker.execute(() -> {
            try {
                PlexClient.Page page = client.movies(library, offset);
                activity.runOnUiThread(() -> {
                    if (!loading.isShowing() || activity.isDestroyed()) return;
                    loading.dismiss();
                    AlertDialog.Builder picker = new AlertDialog.Builder(activity).setTitle(library.title())
                            .setNegativeButton("Back", (window, which) -> show())
                            .setItems(titles(page.movies()), (window, which) -> choosePlayback(client, page.movies().get(which)));
                    if (page.nextOffset() >= 0) picker.setPositiveButton("Next page", (window, which) -> {
                        List<Integer> history = new ArrayList<>(earlierPages);
                        history.add(offset);
                        loadMovies(client, library, page.nextOffset(), history);
                    });
                    if (!earlierPages.isEmpty()) picker.setNeutralButton("Previous", (window, which) -> {
                        int previous = earlierPages.size() - 1;
                        loadMovies(client, library, earlierPages.get(previous), earlierPages.subList(0, previous));
                    });
                    dialog = picker.show();
                });
            } catch (Exception error) {
                finish(loading, message(error, "Could not load Plex movies."));
            }
        });
    }

    private void choosePlayback(PlexClient client, PlexClient.Item movie) {
        dialog = new AlertDialog.Builder(activity).setTitle(movie.title())
                .setItems(new String[]{"Stream movie", "Download movie"}, (window, choice) -> {
                    if (choice == 0) stream(client, movie);
                    else download(client, movie);
                }).setNegativeButton("Cancel", (window, choice) -> show()).show();
    }

    private void stream(PlexClient client, PlexClient.Item movie) {
        AlertDialog loading = new AlertDialog.Builder(activity).setMessage("Checking Plex playback…")
                .setNegativeButton("Cancel", null).show();
        dialog = loading;
        worker.execute(() -> {
            try {
                MovieSource source = client.streamMovie(movie);
                activity.runOnUiThread(() -> {
                    if (!loading.isShowing() || activity.isDestroyed()) return;
                    loading.dismiss();
                    hostStream.accept(source);
                });
            } catch (Exception error) {
                finish(loading, message(error, "Could not stream the selected Plex movie."));
            }
        });
    }

    private void download(PlexClient client, PlexClient.Item movie) {
        ProgressBar progress = new ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal);
        progress.setIndeterminate(true);
        progress.setMax(1000);
        PlexClient.Transfer job = new PlexClient.Transfer();
        transfer = job;
        AlertDialog downloading = new AlertDialog.Builder(activity).setTitle("Downloading " + movie.title())
                .setView(progress).setCancelable(false).setNegativeButton("Cancel", null).show();
        dialog = downloading;
        downloading.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(view -> {
            job.cancel();
            downloading.setTitle("Cancelling download…");
            view.setEnabled(false);
        });
        worker.execute(() -> {
            try {
                client.download(movie, folder, job, (received, size) -> activity.runOnUiThread(() -> {
                    if (downloading.isShowing()) {
                        progress.setIndeterminate(false);
                        progress.setProgress((int) (1000.0 * received / size));
                    }
                }));
                finish(downloading, "Saved for offline viewing. Open it from Plex movies.");
            } catch (Exception error) {
                finish(downloading, job.cancelled() ? "Download cancelled." :
                        message(error, "Could not finish the Plex download."));
            }
        });
    }

    private void finish(AlertDialog previous, String message) {
        activity.runOnUiThread(() -> {
            if (!previous.isShowing() || activity.isDestroyed()) return;
            previous.dismiss();
            transfer = null;
            dialog = new AlertDialog.Builder(activity).setMessage(message)
                    .setPositiveButton("Plex movies", (window, which) -> show()).show();
        });
    }

    private static String[] titles(List<PlexClient.Item> items) {
        return items.stream().map(PlexClient.Item::title).toArray(String[]::new);
    }

    private static String message(Exception error, String fallback) {
        String text = error.getMessage();
        return error.getClass() == IOException.class && text != null ? text : fallback;
    }

    @Override public void close() {
        if (signIn != null) signIn.cancel();
        if (transfer != null) transfer.cancel();
        if (dialog != null) dialog.dismiss();
        worker.shutdownNow();
    }
}

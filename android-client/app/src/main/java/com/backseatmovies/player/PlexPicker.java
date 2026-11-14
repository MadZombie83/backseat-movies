package com.backseatmovies.player;

import android.app.Activity;
import android.app.AlertDialog;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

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
    private final File folder;
    private final Consumer<File> host;
    private final Consumer<File> remove;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private AlertDialog dialog;
    private PlexClient.Transfer transfer;

    PlexPicker(Activity activity, File folder, Consumer<File> host, Consumer<File> remove) {
        this.activity = activity;
        this.folder = folder;
        this.host = host;
        this.remove = remove;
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
        dialog = new AlertDialog.Builder(activity).setTitle("Plex movies")
                .setItems(choices, (window, which) -> {
                    if (which == 0) connect();
                    else {
                        File file = files[which - 1];
                        dialog = new AlertDialog.Builder(activity).setTitle(choices[which])
                                .setPositiveButton("Host movie", (notice, action) -> host.accept(file))
                                .setNeutralButton("Remove", (notice, action) -> confirmRemove(file))
                                .setNegativeButton("Back", (notice, action) -> show()).show();
                    }
                }).setNegativeButton("Close", null).show();
    }

    private void confirmRemove(File file) {
        dialog = new AlertDialog.Builder(activity).setMessage("Remove this downloaded movie?")
                .setPositiveButton("Remove", (notice, action) -> remove.accept(file))
                .setNegativeButton("Back", (notice, action) -> show()).show();
    }

    private void connect() {
        LinearLayout fields = new LinearLayout(activity);
        fields.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        fields.setPadding(padding, 0, padding, 0);
        EditText address = new EditText(activity);
        address.setSingleLine();
        address.setHint("https://server:32400");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        fields.addView(address);
        EditText token = new EditText(activity);
        token.setSingleLine();
        token.setHint("Plex access token");
        token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setSaveEnabled(false);
        fields.addView(token);
        TextView status = new TextView(activity);
        fields.addView(status);
        AlertDialog prompt = new AlertDialog.Builder(activity).setTitle("Connect to Plex").setView(fields)
                .setPositiveButton("Connect", null).setNegativeButton("Back", (window, which) -> show()).show();
        dialog = prompt;
        Button button = prompt.getButton(AlertDialog.BUTTON_POSITIVE);
        button.setOnClickListener(view -> {
            PlexClient client;
            try {
                client = new PlexClient(address.getText().toString().trim(), token.getText().toString().trim());
            } catch (IOException error) {
                status.setText(error.getMessage());
                return;
            }
            token.setText("");
            button.setEnabled(false);
            status.setText("Connecting…");
            worker.execute(() -> {
                try {
                    List<PlexClient.Item> libraries = client.libraries();
                    activity.runOnUiThread(() -> {
                        if (!prompt.isShowing() || activity.isDestroyed()) return;
                        if (libraries.isEmpty()) {
                            status.setText("No personal movie libraries are available to this account.");
                            button.setEnabled(true);
                        } else {
                            prompt.dismiss();
                            chooseLibrary(client, libraries);
                        }
                    });
                } catch (Exception error) {
                    activity.runOnUiThread(() -> {
                        if (!prompt.isShowing() || activity.isDestroyed()) return;
                        status.setText(message(error, "Could not connect to Plex. Check the server and network."));
                        button.setEnabled(true);
                    });
                }
            });
        });
    }

    private void chooseLibrary(PlexClient client, List<PlexClient.Item> libraries) {
        dialog = new AlertDialog.Builder(activity).setTitle("Plex movie libraries")
                .setItems(titles(libraries), (window, which) -> loadMovies(client, libraries.get(which), 0, java.util.Collections.emptyList()))
                .setNegativeButton("Back", (window, which) -> show()).show();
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
                            .setItems(titles(page.movies()), (window, which) -> download(client, page.movies().get(which)));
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
        if (transfer != null) transfer.cancel();
        if (dialog != null) dialog.dismiss();
        worker.shutdownNow();
    }
}

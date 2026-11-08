package com.backseatmovies.player;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.activity.ComponentActivity;
import androidx.annotation.NonNull;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * In-app QR scanner using CameraX and the bundled ML Kit barcode model.
 *
 * This deliberately does not use ZXing's CaptureActivity. The legacy camera
 * activity crashes on some newer Samsung devices immediately after camera
 * permission is granted. CameraX handles camera lifecycle and permission
 * transitions without handing the camera to a separate legacy activity.
 */
public final class ScanActivity extends ComponentActivity {
    public static final String EXTRA_RESULT = "com.backseatmovies.player.SCAN_RESULT";
    public static final String EXTRA_ERROR = "com.backseatmovies.player.SCAN_ERROR";

    private static final int CAMERA_PERMISSION_REQUEST = 401;

    private PreviewView previewView;
    private TextView statusView;
    private BarcodeScanner scanner;
    private ExecutorService analysisExecutor;
    private boolean startingCamera;
    private boolean finished;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        analysisExecutor = Executors.newSingleThreadExecutor();
        try {
            scanner = BarcodeScanning.getClient(new BarcodeScannerOptions.Builder()
                    .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                    .build());
        } catch (RuntimeException error) {
            fail("The QR scanner could not start on this device.");
            return;
        }
        buildUi();
        ensureCameraPermission();
    }

    private void buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        previewView = new PreviewView(this);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        root.addView(previewView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        statusView = new TextView(this);
        statusView.setText("Allow camera access to scan the room QR.");
        statusView.setTextColor(Color.WHITE);
        statusView.setTextSize(16);
        statusView.setGravity(Gravity.CENTER);
        statusView.setBackgroundColor(0xAA000000);
        statusView.setPadding(dp(16), dp(12), dp(16), dp(12));
        FrameLayout.LayoutParams statusParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.TOP);
        statusParams.setMargins(dp(16), dp(32), dp(16), 0);
        root.addView(statusView, statusParams);

        Button cancel = new Button(this);
        cancel.setAllCaps(false);
        cancel.setText("Cancel");
        cancel.setOnClickListener(v -> cancelScan());
        FrameLayout.LayoutParams cancelParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM | Gravity.END);
        cancelParams.setMargins(0, 0, dp(16), dp(24));
        root.addView(cancel, cancelParams);

        setContentView(root);
    }

    private void ensureCameraPermission() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startCamera();
            return;
        }
        statusView.setText("Allow camera access to scan the room QR.");
        requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
    }

    private void startCamera() {
        if (finished || startingCamera) return;
        startingCamera = true;
        statusView.setText("Starting camera…");
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            startingCamera = false;
            if (finished) return;
            try {
                ProcessCameraProvider provider = future.get();
                Preview preview = new Preview.Builder().build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());

                ImageAnalysis analysis = new ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build();
                analysis.setAnalyzer(analysisExecutor, this::analyze);

                provider.unbindAll();
                provider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
                statusView.setText("Point the camera at the room QR code.");
            } catch (Exception error) {
                fail("Camera unavailable: " + error.getClass().getSimpleName() +
                        ". Enter the companion address manually.");
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void analyze(ImageProxy imageProxy) {
        if (finished || imageProxy.getImage() == null) {
            imageProxy.close();
            return;
        }
        InputImage image;
        try {
            image = InputImage.fromMediaImage(imageProxy.getImage(),
                    imageProxy.getImageInfo().getRotationDegrees());
        } catch (RuntimeException error) {
            imageProxy.close();
            return;
        }

        scanner.process(image)
                .addOnSuccessListener(this, (List<Barcode> barcodes) -> {
                    if (finished) return;
                    for (Barcode barcode : barcodes) {
                        String value = barcode.getRawValue();
                        if (value != null && !value.isEmpty()) {
                            finishWithResult(value);
                            return;
                        }
                    }
                })
                .addOnFailureListener(this, error -> {
                    if (!finished && statusView != null)
                        statusView.setText("Scanner could not read the code. Hold steady and try again.");
                })
                .addOnCompleteListener(this, task -> imageProxy.close());
    }

    private void finishWithResult(String value) {
        if (finished) return;
        finished = true;
        Intent result = new Intent();
        result.putExtra(EXTRA_RESULT, value);
        setResult(RESULT_OK, result);
        finish();
    }

    private void fail(String message) {
        if (finished) return;
        finished = true;
        Intent result = new Intent();
        result.putExtra(EXTRA_ERROR, message);
        setResult(RESULT_CANCELED, result);
        finish();
    }

    private void cancelScan() {
        if (!finished) {
            finished = true;
            setResult(RESULT_CANCELED);
        }
        finish();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != CAMERA_PERMISSION_REQUEST) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startCamera();
        } else {
            fail("Camera access was denied. Enter the companion address manually.");
        }
    }

    @Override
    public void onBackPressed() {
        cancelScan();
    }

    @Override
    protected void onDestroy() {
        finished = true;
        if (scanner != null) scanner.close();
        if (analysisExecutor != null) analysisExecutor.shutdownNow();
        super.onDestroy();
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }
}

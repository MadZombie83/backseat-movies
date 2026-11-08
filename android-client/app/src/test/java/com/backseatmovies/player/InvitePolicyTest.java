package com.backseatmovies.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.Result;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeWriter;
import org.junit.Test;

public class InvitePolicyTest {
    @Test
    public void acceptsTrustedPrivateRoomInvitations() {
        assertTrue(InvitePolicy.isRoomInvite("http://192.168.1.50:8787/?join=123456"));
        assertTrue(InvitePolicy.isRoomInvite("https://10.0.0.5:9443/?join=654321"));
        assertTrue(InvitePolicy.isRoomInvite("http://fire.local:8787/?join=111222"));
    }

    @Test
    public void rejectsPublicMalformedAndLookalikeInvitations() {
        assertFalse(InvitePolicy.isRoomInvite("https://example.com/?join=123456"));
        assertFalse(InvitePolicy.isRoomInvite("http://8.8.8.8:8787/?join=123456"));
        assertFalse(InvitePolicy.isRoomInvite("http://192.168.1.50:8787/?join=12345"));
        assertFalse(InvitePolicy.isRoomInvite("http://192.168.1.50:8787/?join=123456&extra=1"));
        assertFalse(InvitePolicy.isRoomInvite("http://user@192.168.1.50:8787/?join=123456"));
        assertFalse(InvitePolicy.isRoomInvite("http://192.168.1.50:8787/stream/abc"));
    }

    @Test
    public void localRoomQrDecodesToTheSameInvitation() throws Exception {
        String invitation = "http://192.168.1.50:8787/?join=123456";
        BitMatrix matrix = new QRCodeWriter().encode(
                invitation, BarcodeFormat.QR_CODE, 300, 300);
        int width = matrix.getWidth();
        int height = matrix.getHeight();
        int[] pixels = new int[width * height];
        for (int y = 0; y < height; y++) {
            for (int x = 0; x < width; x++) {
                pixels[y * width + x] = matrix.get(x, y) ? 0xFF000000 : 0xFFFFFFFF;
            }
        }
        BinaryBitmap bitmap = new BinaryBitmap(new HybridBinarizer(
                new RGBLuminanceSource(width, height, pixels)));
        Result result = new MultiFormatReader().decode(bitmap);
        assertEquals(invitation, result.getText());
        assertTrue(InvitePolicy.isRoomInvite(result.getText()));
    }
}

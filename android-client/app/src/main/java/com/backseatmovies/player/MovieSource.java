package com.backseatmovies.player;

import java.io.FileInputStream;
import java.io.IOException;

interface MovieSource {
    String name();
    long size();
    String mimeType();
    FileInputStream open() throws IOException;
}

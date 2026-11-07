import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../public/vendor/qrcode.js", import.meta.url), "utf8");
const license = readFileSync(
  new URL("../public/vendor/qrcode.LICENSE.txt", import.meta.url),
  "utf8",
);
const provenance = readFileSync(
  new URL("../public/vendor/qrcode.SOURCE.txt", import.meta.url),
  "utf8",
);

test("vendored QR encoder retains its upstream origin and MIT license", () => {
  assert.match(source, /QR Code Generator for JavaScript/);
  assert.match(source, /Copyright \(c\) 2009 Kazuhiko Arase/);
  assert.match(source, /Licensed under the MIT license/);
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2009 Kazuhiko Arase/);
  assert.match(provenance, /qrcode-generator 1\.4\.4/);
  assert.match(provenance, /github\.com\/kazuhikoarase\/qrcode-generator/);
  assert.match(provenance, /fillRect\(col \* cellSize/);
});

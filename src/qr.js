// ── QR Code Scanner & Generator ──────────────────────────────────────────────
// Scanning: jsQR (primary, with preprocessing) + html5-qrcode (camera + fallback)
// Generation: qrcode — toDataURL

import { isOktaVerifyUri } from "./okta-activate.js";
import { isDuoUri } from "./duo-activate.js";
import { isGoogleMigrationUri, buildGoogleMigrationUris } from "./google-migrate.js";
import { cssVar } from "./i18n.js";

let scanner = null;

export async function startScanner(containerId, { onSuccess, onOkta, onDuo, onGoogleMigration, onUnsupported }, signal) {
  const { Html5Qrcode } = await import("html5-qrcode");
  if (signal?.aborted) return;
  const instance = new Html5Qrcode(containerId);
  scanner = instance;
  let handled = false;
  try {
    await instance.start(
      { facingMode: "environment" },
      {
        fps: 15, aspectRatio: 1.0,
        qrbox(width, height) {
          const size = Math.min(280, Math.round(Math.min(width, height) * 0.75));
          return { width: size, height: size };
        },
      },
      (text) => {
        if (handled || signal?.aborted || scanner !== instance) return;
        handled = true;
        stopScanner();
        if (isOktaVerifyUri(text)) onOkta?.(text);
        else if (isDuoUri(text)) onDuo?.(text);
        else if (isGoogleMigrationUri(text)) onGoogleMigration?.(text);
        else if (text.startsWith("otpauth://")) onSuccess(text);
        else onUnsupported?.(text);
      },
      () => {} // The camera keeps scanning when a frame has no code.
    );
    if ((signal?.aborted || scanner !== instance) && instance.isScanning) await instance.stop();
  } catch (error) {
    if (scanner === instance) scanner = null;
    if (!signal?.aborted) throw error;
  }
}

export async function stopScanner() {
  const instance = scanner;
  scanner = null;
  if (instance?.isScanning) {
    try { await instance.stop(); } catch {}
  }
}

/**
 * Load a File/Blob into a canvas at an optional max dimension.
 */
async function fileToCanvas(file, maxDim = 0) {
  const bmp = await createImageBitmap(file);
  let w = bmp.width, h = bmp.height;
  if (maxDim && Math.max(w, h) > maxDim) {
    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return { canvas, ctx, w, h };
}

/**
 * Try decoding QR with jsQR on raw ImageData.
 * Applies contrast enhancement and binarization for dense/low-quality codes.
 */
function tryJsQR(jsQR, imageData, w, h) {
  const data = imageData.data;

  // Attempt 1: original image
  const r1 = jsQR(data, w, h, { inversionAttempts: "attemptBoth" });
  if (r1) return r1.data;

  // Attempt 2: enhanced contrast (stretch histogram)
  const enhanced = new Uint8ClampedArray(data);
  let min = 255, max = 0;
  for (let i = 0; i < enhanced.length; i += 4) {
    const gray = enhanced[i] * 0.299 + enhanced[i + 1] * 0.587 + enhanced[i + 2] * 0.114;
    if (gray < min) min = gray;
    if (gray > max) max = gray;
  }
  const range = max - min || 1;
  for (let i = 0; i < enhanced.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      enhanced[i + c] = Math.round(((enhanced[i + c] - min) / range) * 255);
    }
  }
  const r2 = jsQR(enhanced, w, h, { inversionAttempts: "attemptBoth" });
  if (r2) return r2.data;

  // Attempt 3: binarize (hard threshold at midpoint)
  const binarized = new Uint8ClampedArray(data);
  const mid = (min + max) / 2;
  for (let i = 0; i < binarized.length; i += 4) {
    const gray = binarized[i] * 0.299 + binarized[i + 1] * 0.587 + binarized[i + 2] * 0.114;
    const v = gray > mid ? 255 : 0;
    binarized[i] = binarized[i + 1] = binarized[i + 2] = v;
  }
  const r3 = jsQR(binarized, w, h, { inversionAttempts: "attemptBoth" });
  if (r3) return r3.data;

  return null;
}

export async function scanFromImage(file) {
  const { default: jsQR } = await import("jsqr");
  // Strategy: try jsQR at multiple resolutions, then fall back to html5-qrcode.
  const scales = [0, 1200, 800, 1600]; // 0 = original size
  for (const maxDim of scales) {
    try {
      const { ctx, w, h } = await fileToCanvas(file, maxDim);
      const imageData = ctx.getImageData(0, 0, w, h);
      const result = tryJsQR(jsQR, imageData, w, h);
      if (result) return result;
    } catch {}
  }

  // Fallback: html5-qrcode (ZXing)
  const { Html5Qrcode } = await import("html5-qrcode");
  const tempDiv = document.createElement("div");
  tempDiv.id = "qr-image-" + crypto.randomUUID();
  tempDiv.style.display = "none";
  document.body.appendChild(tempDiv);
  const qr = new Html5Qrcode(tempDiv.id);
  try {
    return await qr.scanFile(file, false);
  } finally {
    try { await qr.clear(); } catch {}
    tempDiv.remove();
  }
}

export async function scanFromScreen() {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: "never" } });
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  try {
    await video.play();
    await new Promise((resolve) => setTimeout(resolve, 300));
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);
  } finally {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }

  // Try jsQR directly on the captured frame first (faster than re-encoding to file)
  const { default: jsQR } = await import("jsqr");
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = tryJsQR(jsQR, imageData, canvas.width, canvas.height);
  if (result) return result;

  // Fallback: encode to file and run full scanFromImage pipeline
  const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
  const file = new File([blob], "screen.png", { type: "image/png" });
  return scanFromImage(file);
}

export async function generateMigrationQrDataUrls(accounts, batchSize = 5) {
  const { default: QRCode } = await import("qrcode");
  const uris = buildGoogleMigrationUris(accounts, batchSize);
  const urls = [];
  for (const uri of uris) {
    const dataUrl = await QRCode.toDataURL(uri, {
      width: 360,
      margin: 3,
      color: { dark: cssVar("--qr-dark"), light: cssVar("--qr-light") },
      errorCorrectionLevel: "M",
    });
    urls.push(dataUrl);
  }
  return urls;
}

export async function generateQrDataUrl(account) {
  const { default: QRCode } = await import("qrcode");
  const isHotp = account.account_type === "hotp";
  const type = isHotp ? "hotp" : "totp";
  const params = new URLSearchParams({
    secret: account.secret,
    issuer: account.issuer || "",
    algorithm: account.algorithm || "SHA1",
    digits: String(account.digits || 6),
  });
  if (isHotp) {
    params.set("counter", String(account.counter || 0));
  } else {
    params.set("period", String(account.period || 30));
  }
  const label = account.issuer
    ? `${encodeURIComponent(account.issuer)}:${encodeURIComponent(account.name)}`
    : encodeURIComponent(account.name);
  const uri = `otpauth://${type}/${label}?${params}`;
  return QRCode.toDataURL(uri, {
    width: 256,
    margin: 4,
    color: { dark: cssVar("--qr-dark"), light: cssVar("--qr-light") },
  });
}

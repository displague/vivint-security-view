"use strict";

const { normalizeDetections } = require("./detections-client");

const MAX_BODY_BYTES = 256000;

function unavailable() {
  return {
    configured: true,
    ok: false,
    cameras: [],
    reason: "detection source unavailable"
  };
}

async function loadLiveDetections(detectionUrl, options, fetchImpl = globalThis.fetch) {
  const cameraId = options && options.cameraId ? String(options.cameraId) : "";
  if (!detectionUrl) {
    return {
      configured: false,
      ok: true,
      cameras: [],
      reason: "detection source not configured"
    };
  }
  let url;
  try {
    url = new URL(detectionUrl);
  } catch {
    return unavailable();
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return unavailable();
  }
  if (url.username || url.password) {
    return unavailable();
  }
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(2500)
    });
  } catch {
    return unavailable();
  }
  if (!response || response.status < 200 || response.status >= 300) {
    return unavailable();
  }
  let bytes;
  try {
    bytes = await response.arrayBuffer();
  } catch {
    return unavailable();
  }
  if (!bytes || bytes.byteLength > MAX_BODY_BYTES) {
    return unavailable();
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    return unavailable();
  }
  return {
    configured: true,
    ok: true,
    cameras: normalizeDetections(payload, { cameraId }).cameras
  };
}

module.exports = { loadLiveDetections };

"use strict";

const { normalizeEvents, parseHours } = require("./events-client");

const MAX_BODY_BYTES = 1_000_000;

async function loadDetectionEvents(eventsUrl, options, fetchImpl = globalThis.fetch) {
  const hours = parseHours(options && options.hours);
  const camera = options && options.camera ? String(options.camera).trim() : "";
  if (!eventsUrl) {
    return { configured: false, events: [] };
  }
  let url;
  try {
    url = new URL(eventsUrl);
  } catch {
    throw new Error("unavailable");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("unavailable");
  }
  url.searchParams.set("hours", String(hours));
  if (camera) {
    url.searchParams.set("camera", camera.slice(0, 80));
  }
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(5000)
  });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error("unavailable");
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) {
    throw new Error("unavailable");
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new Error("unavailable");
  }
  return { configured: true, events: normalizeEvents(payload) };
}

module.exports = { loadDetectionEvents };

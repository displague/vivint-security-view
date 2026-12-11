"use strict";

const MAX_CAMERAS = 64;
const MAX_BOXES = 24;
const STALE_SECONDS = 15;
const MAX_ZOOM = 3;

function finiteNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }
  if (typeof value === "string" && value.trim() === "") {
    return null;
  }
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanLabel(value) {
  if (typeof value !== "string") {
    return null;
  }
  const label = value.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z][A-Za-z0-9 ._-]{0,39}$/.test(label)) {
    return null;
  }
  return label;
}

function cleanScore(value) {
  const score = finiteNumber(value);
  if (score === null || score < 0 || score > 1) {
    return null;
  }
  return Math.round(score * 1000) / 1000;
}

function cleanId(value) {
  const id = String(value || "").trim();
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(id) ? id : "";
}

function frameOf(value) {
  const pair = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? [value.width, value.height]
      : null;
  if (!pair) {
    return null;
  }
  const width = finiteNumber(pair[0]);
  const height = finiteNumber(pair[1]);
  if (width === null || height === null || width <= 1 || height <= 1 || width > 10000 || height > 10000) {
    return null;
  }
  return { width, height };
}

function boxOf(value) {
  if (!Array.isArray(value) || value.length < 4) {
    return null;
  }
  const numbers = value.slice(0, 4).map(finiteNumber);
  if (numbers.some((number) => number === null)) {
    return null;
  }
  let [x0, y0, x1, y1] = numbers;
  if (x1 < x0) {
    [x0, x1] = [x1, x0];
  }
  if (y1 < y0) {
    [y0, y1] = [y1, y0];
  }
  if (x1 - x0 < 1e-6 || y1 - y0 < 1e-6) {
    return null;
  }
  const normalized = [x0, y0, x1, y1].every((number) => number >= -0.001 && number <= 1.001);
  if (normalized) {
    return {
      unit: "normalized",
      box: [x0, y0, x1, y1].map((number) => Math.min(1, Math.max(0, number)))
    };
  }
  if ([x0, y0, x1, y1].some((number) => number < 0 || number > 10000)) {
    return null;
  }
  return { unit: "pixel", box: [x0, y0, x1, y1] };
}

function boxesFrom(entry) {
  const list = Array.isArray(entry.objects)
    ? entry.objects
    : Array.isArray(entry.detections)
      ? entry.detections
      : [];
  const boxes = [];
  for (const item of list) {
    if (boxes.length >= MAX_BOXES) {
      break;
    }
    if (!item || typeof item !== "object") {
      continue;
    }
    const label = cleanLabel(item.label);
    const score = cleanScore(item.score);
    const box = boxOf(item.box);
    if (!label || score === null || !box) {
      continue;
    }
    boxes.push({ label, score, unit: box.unit, box: box.box });
  }
  return boxes;
}

function updatedOf(entry, fallback) {
  const value = finiteNumber(entry && entry.at);
  if (value !== null && value >= 0) {
    return value;
  }
  const updated = finiteNumber(entry && entry.updated);
  if (updated !== null && updated >= 0) {
    return updated;
  }
  return fallback;
}

function normalizeDetections(payload, options) {
  const fallbackId = cleanId(options && options.cameraId);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { cameras: [] };
  }
  const cameras = [];
  const push = (id, entry, frame, updated) => {
    const cameraId = cleanId(id);
    if (!cameraId || cameras.length >= MAX_CAMERAS) {
      return;
    }
    cameras.push({
      id: cameraId,
      frame: frameOf(entry && entry.frame) || frameOf(entry && entry.frame_size) || frameOf(entry && entry.size) || frame || null,
      updated: updatedOf(entry, updated),
      boxes: boxesFrom(entry || {})
    });
  };

  if (Array.isArray(payload.cameras)) {
    const sharedUpdated = updatedOf(payload, null);
    for (const entry of payload.cameras) {
      if (entry && typeof entry === "object") {
        push(entry.id, entry, null, sharedUpdated);
      }
    }
    return { cameras };
  }

  if (Array.isArray(payload.detections) || Array.isArray(payload.objects)) {
    if (fallbackId) {
      push(
        fallbackId,
        payload,
        frameOf(payload.frame_size) || frameOf(payload.size),
        updatedOf(payload, null)
      );
    }
  }
  return { cameras };
}

function seconds(value) {
  const number = finiteNumber(value);
  if (number === null) {
    return null;
  }
  return number > 1e12 ? number / 1000 : number;
}

function isFresh(updated, nowSeconds, maxAge) {
  const stamp = seconds(updated);
  if (stamp === null) {
    return true;
  }
  const now = seconds(nowSeconds);
  if (now === null) {
    return true;
  }
  return now - stamp <= (maxAge || STALE_SECONDS);
}

function contentFrame(entry, videoFrame) {
  if (entry && entry.frame && entry.frame.width > 1 && entry.frame.height > 1) {
    return entry.frame;
  }
  if (videoFrame && videoFrame.width > 1 && videoFrame.height > 1) {
    return videoFrame;
  }
  return null;
}

function mapBoxToDisplay(detection, frame, viewWidth, viewHeight, fit) {
  if (!(viewWidth > 0) || !(viewHeight > 0) || !detection) {
    return null;
  }
  const source = frame && frame.width > 1 && frame.height > 1 ? frame : null;
  if (!source) {
    return null;
  }
  let [x0, y0, x1, y1] = detection.box;
  if (detection.unit !== "pixel") {
    x0 *= source.width;
    x1 *= source.width;
    y0 *= source.height;
    y1 *= source.height;
  }
  const scale = fit === "contain"
    ? Math.min(viewWidth / source.width, viewHeight / source.height)
    : Math.max(viewWidth / source.width, viewHeight / source.height);
  const offsetX = (viewWidth - source.width * scale) / 2;
  const offsetY = (viewHeight - source.height * scale) / 2;
  return {
    x: x0 * scale + offsetX,
    y: y0 * scale + offsetY,
    width: (x1 - x0) * scale,
    height: (y1 - y0) * scale,
    label: detection.label,
    score: detection.score
  };
}

function zoomTransform(rect, viewWidth, viewHeight) {
  if (!rect || !(rect.width > 1) || !(rect.height > 1) || !(viewWidth > 0) || !(viewHeight > 0)) {
    return { x: 0, y: 0, scale: 1 };
  }
  let scale = Math.min(viewWidth / rect.width, viewHeight / rect.height) * 0.72;
  if (!Number.isFinite(scale) || scale < 1) {
    scale = 1;
  }
  if (scale > MAX_ZOOM) {
    scale = MAX_ZOOM;
  }
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  let x = viewWidth / 2 - centerX * scale;
  let y = viewHeight / 2 - centerY * scale;
  x = Math.min(0, Math.max(viewWidth * (1 - scale), x));
  y = Math.min(0, Math.max(viewHeight * (1 - scale), y));
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    scale: Math.round(scale * 1000) / 1000
  };
}

function pickBox(rects) {
  let best = null;
  for (const rect of rects) {
    if (!best || rect.score > best.score || (rect.score === best.score && rect.width * rect.height > best.width * best.height)) {
      best = rect;
    }
  }
  return best;
}

function labelColor(label) {
  let hash = 0;
  for (let index = 0; index < label.length; index += 1) {
    hash = (hash * 33 + label.charCodeAt(index)) >>> 0;
  }
  return `hsl(${hash % 360} 70% 62%)`;
}

function drawBoxes(ctx, rects, show) {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  ctx.clearRect(0, 0, width, height);
  if (!show) {
    return;
  }
  ctx.lineWidth = 2;
  ctx.font = "12px sans-serif";
  for (const rect of rects) {
    ctx.strokeStyle = labelColor(rect.label);
    ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    const textWidth = Math.min(ctx.measureText(rect.label).width + 8, Math.max(rect.width, 24));
    const top = Math.max(rect.y - 16, 0);
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(rect.x, top, textWidth, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText(rect.label, rect.x + 4, top + 12);
  }
}

function renderSession(session, entry, options) {
  const stage = session.zoomStage;
  const canvas = session.detCanvas;
  const video = session.video;
  if (!stage || !canvas || !video) {
    return;
  }
  const viewWidth = stage.clientWidth || video.clientWidth || 0;
  const viewHeight = stage.clientHeight || video.clientHeight || 0;
  if (canvas.width !== viewWidth || canvas.height !== viewHeight) {
    canvas.width = viewWidth;
    canvas.height = viewHeight;
  }
  const ctx = session.detCtx || canvas.getContext("2d");
  const fresh = !entry || isFresh(entry.updated, Date.now());
  const frame = contentFrame(entry, {
    width: video.videoWidth,
    height: video.videoHeight
  });
  const boxes = fresh && entry ? entry.boxes : [];
  const rects = [];
  for (const box of boxes) {
    const source = box.unit === "pixel" ? entry && entry.frame : frame;
    const rect = mapBoxToDisplay(box, source, viewWidth, viewHeight, options.fit || "cover");
    if (rect && rect.width > 0 && rect.height > 0) {
      rects.push(rect);
    }
  }
  drawBoxes(ctx, rects, Boolean(options.show));
  const zoom = options.zoom ? zoomTransform(pickBox(rects), viewWidth, viewHeight) : { x: 0, y: 0, scale: 1 };
  stage.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
}

function watch(sessions, options) {
  const showEl = options && options.show;
  const zoomEl = options && options.zoom;
  const statusEl = options && options.status;
  const fit = (options && options.fit) || "cover";
  let latest = { configured: true, ok: true, cameras: [] };
  let timer = 0;

  function apply() {
    const configured = latest.configured !== false;
    if (showEl) {
      showEl.disabled = !configured;
      if (!configured) {
        showEl.checked = false;
      }
    }
    if (zoomEl) {
      zoomEl.disabled = !configured;
      if (!configured) {
        zoomEl.checked = false;
      }
    }
    if (statusEl) {
      statusEl.textContent = !configured
        ? "detection source not configured"
        : latest.ok === false
          ? "detection source unavailable"
          : "";
    }
    const byId = new Map((latest.cameras || []).map((camera) => [camera.id, camera]));
    for (const session of sessions) {
      renderSession(session, byId.get(session.camera.id) || null, {
        show: Boolean(showEl && showEl.checked),
        zoom: Boolean(zoomEl && zoomEl.checked),
        fit
      });
    }
  }

  async function pull() {
    try {
      const response = await fetch("/api/detections", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("unavailable");
      }
      const body = await response.json();
      latest = body && typeof body === "object" ? body : { configured: false, cameras: [] };
    } catch {
      latest = {
        configured: latest.configured !== false,
        ok: false,
        cameras: [],
        reason: "detection source unavailable"
      };
    }
    apply();
    if (latest.configured === false && timer) {
      clearInterval(timer);
      timer = 0;
    }
  }

  if (showEl) {
    showEl.addEventListener("change", apply);
  }
  if (zoomEl) {
    zoomEl.addEventListener("change", apply);
  }
  pull();
  timer = setInterval(pull, 1000);
  return function stop() {
    if (timer) {
      clearInterval(timer);
    }
  };
}

const detectionView = {
  STALE_SECONDS,
  normalizeDetections,
  isFresh,
  contentFrame,
  mapBoxToDisplay,
  zoomTransform,
  pickBox,
  watch
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = detectionView;
}
if (typeof window !== "undefined") {
  window.DetectionView = detectionView;
}

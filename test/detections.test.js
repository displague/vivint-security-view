"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeDetections,
  isFresh,
  mapBoxToDisplay,
  zoomTransform,
  pickBox
} = require("../src/detections-client");
const { loadLiveDetections } = require("../src/detections-source");

test("multi-camera feed keeps class labels and drops names and stream urls", () => {
  const body = normalizeDetections({
    cameras: [
      {
        id: "cam-1",
        name: "Front Door",
        source: "rtsp://secret.example/cam",
        frame: { width: 640, height: 360 },
        objects: [
          { label: "person", score: 0.91, box: [0.1, 0.2, 0.4, 0.8], name: "Ada" },
          { label: "not a label!", score: 0.5, box: [0, 0, 1, 1] }
        ]
      }
    ]
  });
  const text = JSON.stringify(body);
  assert.equal(body.cameras.length, 1);
  assert.deepEqual(body.cameras[0].boxes[0], {
    label: "person",
    score: 0.91,
    unit: "normalized",
    box: [0.1, 0.2, 0.4, 0.8]
  });
  assert.equal(body.cameras[0].boxes.length, 1);
  assert.doesNotMatch(text, /Ada|Front Door|secret|rtsp/);
});

test("single-camera pixel feed needs a camera id and a frame size", () => {
  const payload = {
    source: "rtsp://secret.example/sd",
    frame_size: [640, 360],
    updated: 100,
    detections: [{ label: "dog", score: 0.7, box: [10, 20, 110, 140] }]
  };
  assert.deepEqual(normalizeDetections(payload, {}).cameras, []);
  const body = normalizeDetections(payload, { cameraId: "yard" });
  assert.equal(body.cameras[0].id, "yard");
  assert.deepEqual(body.cameras[0].frame, { width: 640, height: 360 });
  assert.equal(body.cameras[0].boxes[0].unit, "pixel");
  assert.equal(body.cameras[0].updated, 100);
  assert.doesNotMatch(JSON.stringify(body), /secret|rtsp/);
});

test("cover mapping uses the detector frame, not the element aspect", () => {
  const detection = { label: "person", score: 0.5, unit: "pixel", box: [0, 0, 64, 36] };
  const rect = mapBoxToDisplay(detection, { width: 640, height: 360 }, 200, 180, "cover");
  assert.ok(rect);
  assert.equal(rect.x, -60);
  assert.equal(rect.y, 0);
  assert.equal(rect.width, 32);
  assert.equal(rect.height, 18);
});

test("normalized boxes scale onto the displayed frame", () => {
  const detection = { label: "person", score: 0.5, unit: "normalized", box: [0.1, 0.2, 0.5, 0.6] };
  const rect = mapBoxToDisplay(detection, { width: 100, height: 50 }, 100, 50, "contain");
  assert.equal(rect.x, 10);
  assert.equal(rect.y, 10);
  assert.equal(rect.width, 40);
  assert.equal(rect.height, 20);
});

test("pixel boxes without a frame are not guessed", () => {
  const detection = { label: "person", score: 0.5, unit: "pixel", box: [1, 2, 3, 4] };
  assert.equal(mapBoxToDisplay(detection, null, 320, 180, "cover"), null);
});

test("zoom eases to identity when the box is gone and stays inside the tile", () => {
  assert.deepEqual(zoomTransform(null, 320, 180), { x: 0, y: 0, scale: 1 });
  const zoom = zoomTransform({ x: 40, y: 30, width: 40, height: 30, score: 0.9 }, 320, 180);
  assert.ok(zoom.scale > 1);
  assert.ok(zoom.scale <= 3);
  assert.ok(zoom.x <= 0);
  assert.ok(zoom.y <= 0);
  assert.ok(zoom.x + 320 * zoom.scale >= 320 - 0.05);
  assert.ok(zoom.y + 180 * zoom.scale >= 180 - 0.05);
});

test("the current box is the highest score", () => {
  const picked = pickBox([
    { score: 0.4, width: 80, height: 80 },
    { score: 0.9, width: 10, height: 10 },
    { score: 0.9, width: 30, height: 30 }
  ]);
  assert.equal(picked.width, 30);
});

test("a snapshot older than the heartbeat window is stale", () => {
  assert.equal(isFresh(100, 110, 15), true);
  assert.equal(isFresh(100, 120, 15), false);
  assert.equal(isFresh(null, 120, 15), true);
});

test("an unset detection url does not fetch", async () => {
  const body = await loadLiveDetections("", {}, async () => {
    throw new Error("fetched");
  });
  assert.equal(body.configured, false);
  assert.equal(body.reason, "detection source not configured");
  assert.deepEqual(body.cameras, []);
});

test("the loader refuses redirects and non-http urls without echoing them", async () => {
  const fileUrl = await loadLiveDetections("file:///tmp/feed.json", {}, async () => {
    throw new Error("fetched");
  });
  assert.equal(fileUrl.ok, false);
  assert.doesNotMatch(JSON.stringify(fileUrl), /tmp/);
  const redirected = await loadLiveDetections("http://127.0.0.1:9/cameras.json", {}, async () => ({
    status: 302,
    arrayBuffer: async () => Buffer.from("[]")
  }));
  assert.equal(redirected.configured, true);
  assert.equal(redirected.ok, false);
  assert.deepEqual(redirected.cameras, []);
});

test("the loader returns only the public camera list", async () => {
  const body = await loadLiveDetections(
    "http://127.0.0.1:9/cameras.json",
    {},
    async () => ({
      status: 200,
      arrayBuffer: async () => Buffer.from(JSON.stringify({
        cameras: [
          {
            id: "cam-1",
            name: "Kitchen",
            objects: [{ label: "chair", score: 0.66, box: [0, 0, 0.2, 0.2] }]
          }
        ]
      }))
    })
  );
  assert.equal(body.ok, true);
  assert.equal(body.cameras[0].boxes[0].label, "chair");
  assert.doesNotMatch(JSON.stringify(body), /Kitchen|127\.0\.0\.1/);
});

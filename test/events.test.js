const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeEvents, parseHours, formatDuration } = require("../src/events-client");
const { loadDetectionEvents } = require("../src/events-source");
const { eventsDocument, cameraEventsDrawer } = require("../src/events-page");

test("normalize keeps anonymous detection fields and drops names and images", () => {
  const events = normalizeEvents({
    events: [
      {
        camera: "cam-a",
        label: "Vehicle",
        start: 1_700_000_000,
        end: 1_700_000_040,
        box: [0, 0.1, 0.5, 0.9],
        name: "should-not-pass",
        room: "room-a",
        image: "abc",
        thumbnail: "abc"
      },
      { camera: "cam-a", label: "person", start: 1_700_000_100, end: 1_700_000_100, box: null }
    ]
  });
  assert.equal(events.length, 2);
  assert.deepEqual(Object.keys(events[0]).sort(), ["box", "camera", "end", "label", "start"]);
  assert.equal(events[0].label, "person");
  assert.equal(events[1].label, "vehicle");
  assert.equal(JSON.stringify(events).includes("should-not-pass"), false);
  assert.equal(JSON.stringify(events).includes("room-a"), false);
});

test("normalize rejects labels and timestamps that are not detections", () => {
  const events = normalizeEvents({
    events: [
      { camera: "cam-a", label: "<script>", start: 1_700_000_000, end: 1_700_000_010 },
      { camera: "cam-a", label: "person", start: 10, end: 20 },
      { camera: "", label: "person", start: 1_700_000_000, end: 1_700_000_010 }
    ]
  });
  assert.deepEqual(events, []);
});

test("hours stay inside a one to forty-eight hour window", () => {
  assert.equal(parseHours(undefined), 24);
  assert.equal(parseHours("0"), 1);
  assert.equal(parseHours("100"), 48);
  assert.equal(formatDuration(100, 100), "");
  assert.equal(formatDuration(100, 130), "30s");
  assert.equal(formatDuration(100, 100 + 3600), "1h");
});

test("an unset source reports that it is not configured and does not fetch", async () => {
  let called = false;
  const body = await loadDetectionEvents("", { hours: 24 }, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.deepEqual(body, { configured: false, events: [] });
});

test("a configured source is reduced to the public event fields", async () => {
  const body = await loadDetectionEvents(
    "http://events.example/events",
    { camera: "cam-a", hours: 12 },
    async (url) => {
      assert.equal(url.searchParams.get("camera"), "cam-a");
      assert.equal(url.searchParams.get("hours"), "12");
      return {
        status: 200,
        arrayBuffer: async () =>
          Buffer.from(
            JSON.stringify({
              events: [
                {
                  camera: "cam-a",
                  label: "person",
                  start: 1_700_000_000,
                  end: 1_700_000_020,
                  box: [0, 0, 1, 1],
                  name: "hidden"
                }
              ]
            })
          )
      };
    }
  );
  assert.equal(body.configured, true);
  assert.equal(body.events[0].name, undefined);
  assert.equal(body.events[0].label, "person");
});

test("redirects and failed sources stay unavailable", async () => {
  await assert.rejects(
    () =>
      loadDetectionEvents("http://events.example/events", {}, async () => ({
        status: 302,
        arrayBuffer: async () => Buffer.from("{}")
      })),
    /unavailable/
  );
});

test("pages say the source is not configured and never embed event names", () => {
  const page = eventsDocument({ configured: false, cameras: [{ id: "cam-a", name: "Door" }] });
  const drawer = cameraEventsDrawer({ configured: false, cameraId: "cam-a" });
  assert.match(page, /events source not configured/);
  assert.match(drawer, /events source not configured/);
  assert.equal(page.includes("<script"), false);
  const ready = eventsDocument({ configured: true, cameras: [{ id: "cam-a", name: "A < B" }] });
  assert.equal(ready.includes("events source not configured"), false);
  assert.match(ready, /A \\u003c B/);
  assert.equal(ready.includes("A < B"), false);
});

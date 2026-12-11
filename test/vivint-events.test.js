const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createVivintEventService,
  eventsFromPubnub,
  parseSubscribeBody,
  readBroadcastSession,
  subscribeUrl
} = require("../src/vivint-events");

const NOW = 1_700_000_100;

function ring(extra = {}) {
  return {
    t: "account_partition",
    op: "u",
    da: {
      d: [
        {
          _id: "cam-a",
          dng: 1,
          n: "Front door",
          caip: "10.0.0.8",
          t: "vivint_dbc300_camera_device",
          ...extra
        }
      ]
    }
  };
}

test("doorbell and motion updates become anonymous timeline events", () => {
  const ringEvents = eventsFromPubnub(ring(), NOW);
  assert.equal(ringEvents.length, 1);
  assert.deepEqual(ringEvents[0], {
    camera: "cam-a",
    time: NOW,
    type: "doorbell_ring",
    label: "doorbell_ring",
    start: NOW,
    end: NOW,
    box: null
  });
  const encoded = JSON.stringify(ringEvents);
  assert.equal(encoded.includes("Front door"), false);
  assert.equal(encoded.includes("10.0.0.8"), false);

  const motion = eventsFromPubnub(
    {
      t: "account_partition",
      op: "u",
      da: {
        d: [{ _id: "cam-b", vdt: 1, act: "camera_device", n: "Hall" }]
      }
    },
    NOW
  );
  assert.equal(motion[0].type, "vivint_motion");
  assert.equal(motion[0].label, "vivint_motion");
  assert.equal(JSON.stringify(motion).includes("Hall"), false);
});

test("thumbnails, clips, locks, and writes are not events", () => {
  assert.deepEqual(
    eventsFromPubnub(
      {
        t: "account_partition",
        op: "u",
        da: { d: [{ _id: "cam-a", ctd: "2026-01-01T00:00:00Z", t: "camera_device" }] }
      },
      NOW
    ),
    []
  );
  assert.deepEqual(
    eventsFromPubnub(
      {
        t: "account_partition",
        op: "u",
        da: { d: [{ _id: "cam-a", t: "camera_device" }] }
      },
      NOW
    ),
    []
  );
  assert.deepEqual(
    eventsFromPubnub(
      {
        t: "account_partition",
        op: "u",
        da: { d: [{ _id: "lock-1", t: "door_lock_device", s: 1 }] }
      },
      NOW
    ),
    []
  );
  assert.deepEqual(eventsFromPubnub({ t: "account_system", da: {} }, NOW), []);
});

test("an exact motion key set is kept and a burst collapses", async () => {
  const service = createVivintEventService({
    enabled: true,
    now: () => NOW,
    fetchImpl: (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      })
  });
  assert.equal(
    await service.attachClient({
      async getAuthUserData() {
        return { u: { _id: "abc123", mbc: "channel1" } };
      }
    }),
    true
  );
  const message = {
    t: "account_partition",
    op: "u",
    da: { d: [{ _id: "cam-c", act: "vivint_odc350_camera_device", s: 1 }] }
  };
  assert.equal(service.ingest(message, NOW).length, 1);
  assert.equal(service.ingest(message, NOW + 1).length, 0);
  assert.equal(service.snapshot().events[0].type, "vivint_motion");
  assert.equal(JSON.stringify(service.snapshot()).includes("vivint_odc350"), false);
  service.stop();
});

test("the feed stays not configured until a session exists", async () => {
  const service = createVivintEventService({
    enabled: true,
    now: () => NOW,
    fetchImpl: async () => {
      throw new Error("should not subscribe");
    }
  });
  assert.deepEqual(service.snapshot(), {
    configured: false,
    status: "not configured",
    events: []
  });
  let calls = 0;
  assert.equal(
    await service.attachClient({
      async getAuthUserData() {
        calls += 1;
        return { u: { _id: "abc", mbc: "" } };
      }
    }),
    false
  );
  assert.equal(calls, 1);
  assert.equal(service.snapshot().status, "not configured");
  assert.equal(JSON.stringify(service.snapshot()).includes("refresh"), false);
});

test("a disabled feed does not read the session", async () => {
  const service = createVivintEventService({ enabled: false, envValue: "0" });
  let calls = 0;
  assert.equal(
    await service.attachClient({
      async getAuthUserData() {
        calls += 1;
        return { u: { _id: "abc", mbc: "channel" } };
      }
    }),
    false
  );
  assert.equal(calls, 0);
});

test("subscribe uses the authuser channel and no account secret", () => {
  const session = readBroadcastSession({
    u: { _id: "abc123", mbc: "broadcast", refresh_token: "nope", e: "person@example.com" }
  });
  assert.deepEqual(session, { userId: "abc123", channel: "broadcast" });
  const url = subscribeUrl(session, { timetoken: "0" });
  assert.equal(url.origin, "https://ps.pndsn.com");
  assert.match(url.pathname, /PlatformChannel%23broadcast/);
  assert.equal(url.searchParams.get("uuid"), "pn-ABC123");
  assert.equal(url.href.includes("nope"), false);
  assert.equal(url.href.includes("person@example.com"), false);
  assert.equal(readBroadcastSession({ u: { _id: "abc", mbc: "bad/channel" } }), null);
});

test("a live subscribe stores a ring the timeline can merge", async () => {
  let calls = 0;
  const service = createVivintEventService({
    enabled: true,
    now: () => NOW,
    fetchImpl: (url, options) =>
      new Promise((resolve, reject) => {
        calls += 1;
        if (calls === 1) {
          assert.match(String(url), /PlatformChannel%23broadcast/);
          resolve({
            status: 200,
            json: async () => ({
              t: { t: "14907073762270421", r: 1 },
              m: [{ d: ring() }]
            })
          });
          return;
        }
        options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      })
  });
  const live = [];
  service.subscribe((events) => live.push(...events));
  assert.equal(
    await service.attachClient({
      tokens: { refresh_token: "secret-token", access_token: "access" },
      async getAuthUserData() {
        return { u: { _id: "abc123", mbc: "broadcast", n: "Owner" } };
      }
    }),
    true
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  service.stop();
  const body = service.snapshot({ hours: 24, camera: "cam-a" });
  assert.equal(body.configured, true);
  assert.equal(body.status, "ok");
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].type, "doorbell_ring");
  assert.equal(body.events[0].label, "doorbell_ring");
  assert.deepEqual(Object.keys(body.events[0]).sort(), [
    "box",
    "camera",
    "end",
    "label",
    "start",
    "time",
    "type"
  ]);
  const encoded = JSON.stringify(service);
  assert.equal(encoded.includes("secret-token"), false);
  assert.equal(encoded.includes("Owner"), false);
  assert.equal(live[0].type, "doorbell_ring");
  assert.equal(service.snapshot({ camera: "other" }).events.length, 0);
  const parsed = parseSubscribeBody({ t: { t: "12", r: 4 }, m: [{ d: { t: "account_partition" } }, { d: "nope" }] });
  assert.equal(parsed.timetoken, "12");
  assert.equal(parsed.messages.length, 1);
});

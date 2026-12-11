const test = require("node:test");
const assert = require("node:assert/strict");
const {
  publicName,
  techFromDevice,
  techFromRecord,
  formatOnline,
  latencyBadge,
  snapshotFilename
} = require("../src/camera-meta");

test("display name override wins over the panel name", () => {
  assert.equal(publicName({ name: "Panel name", displayName: " Porch " }), "Porch");
  assert.equal(publicName({ camera_name: "Panel name", display_name: "Gate" }), "Gate");
  assert.equal(publicName({ name: "Panel name" }), "Panel name");
  assert.equal(publicName({ id: "cam-1" }), "cam-1");
});

test("device tech prefers firmware, then software, then current version", () => {
  assert.deepEqual(
    techFromDevice({ caip: "10.0.0.8", fwv: "1.2", sv: "9", csv: "8", wiss: "44", ol: true }),
    { ip: "10.0.0.8", firmware: "1.2", wifiSignal: 44, online: true }
  );
  assert.deepEqual(techFromDevice({ sv: "3.4", ol: false }), {
    ip: null,
    firmware: "3.4",
    wifiSignal: null,
    online: false
  });
  assert.equal(techFromDevice({ wiss: "nope" }).wifiSignal, null);
  assert.equal(techFromDevice({}).online, null);
});

test("stored records keep a local display name out of the tech fields", () => {
  assert.deepEqual(
    techFromRecord({
      display_name: "Porch",
      camera_ip: "10.0.0.8",
      firmware_version: "1.2",
      wifi_signal: 0,
      online: true
    }),
    { ip: "10.0.0.8", firmware: "1.2", wifiSignal: 0, online: true }
  );
});

test("online and latency badges stay generic", () => {
  assert.equal(formatOnline(true), "yes");
  assert.equal(formatOnline(false), "no");
  assert.equal(formatOnline(null), "-");
  assert.deepEqual(latencyBadge(undefined), { text: "LIVE", lag: false });
  assert.deepEqual(latencyBadge(1.2), { text: "LIVE", lag: false });
  assert.deepEqual(latencyBadge(3.24), { text: "3.2s", lag: true });
});

test("snapshot filenames do not keep spaces or other odd characters", () => {
  const name = snapshotFilename("front door", new Date("2026-12-11T00:00:00.000Z"));
  assert.equal(name, "front-door-2026-12-11T00-00-00-000Z.jpg");
});

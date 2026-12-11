const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeCameraRecords } = require("../src/vivint-refresh");

test("a refresh keeps a local display name and stores panel tech fields", () => {
  const merged = mergeCameraRecords(
    [{ camera_id: "1", camera_name: "Old", display_name: "Porch" }],
    [
      {
        camera_id: "1",
        camera_name: "New",
        camera_ip: "10.0.0.3",
        firmware_version: "2",
        wifi_signal: 5,
        online: false
      }
    ]
  );
  assert.equal(merged[0].display_name, "Porch");
  assert.equal(merged[0].camera_name, "New");
  assert.equal(merged[0].firmware_version, "2");
  assert.equal(merged[0].online, false);
});

test("cameras.json display name and tech load without a settings file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vivint-view-"));
  const camerasPath = path.join(dir, "cameras.json");
  fs.writeFileSync(
    camerasPath,
    JSON.stringify({
      cameras: [
        {
          id: "door",
          name: "Panel",
          displayName: "Porch",
          rtspUrl: "rtsp://user:pass@10.0.0.2:554/stream",
          camera_ip: "10.0.0.2",
          firmware_version: "1",
          wifi_signal: 20,
          online: true
        }
      ]
    })
  );
  process.env.CAMERAS_FILE = camerasPath;
  process.env.SETTINGS_FILE = path.join(dir, "missing-settings.json");
  const configPath = require.resolve("../src/config");
  delete require.cache[configPath];
  const { loadConfig } = require("../src/config");
  const config = loadConfig();
  assert.equal(config.cameras[0].displayName, "Porch");
  assert.equal(config.cameras[0].name, "Panel");
  assert.deepEqual(config.cameras[0].tech, {
    ip: "10.0.0.2",
    firmware: "1",
    wifiSignal: 20,
    online: true
  });
});

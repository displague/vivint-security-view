function firstText(...values) {
  for (const value of values) {
    if (value == null) {
      continue;
    }
    const text = String(value).trim();
    if (text) {
      return text;
    }
  }
  return null;
}

function finiteNumber(value) {
  if (value == null || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function publicName(camera) {
  const override = firstText(camera?.displayName, camera?.display_name);
  if (override) {
    return override;
  }
  return firstText(camera?.name, camera?.camera_name, camera?.id) || "Camera";
}

function techFromDevice(device) {
  if (!device || typeof device !== "object") {
    return { ip: null, firmware: null, wifiSignal: null, online: null };
  }
  const online = device.ol;
  return {
    ip: firstText(device.caip),
    firmware: firstText(device.fwv, device.sv, device.csv),
    wifiSignal: finiteNumber(device.wiss),
    online: typeof online === "boolean" ? online : null
  };
}

function techFromRecord(camera) {
  if (!camera || typeof camera !== "object") {
    return { ip: null, firmware: null, wifiSignal: null, online: null };
  }
  const online = camera.online;
  return {
    ip: firstText(camera.camera_ip, camera.ip),
    firmware: firstText(camera.firmware_version, camera.firmware),
    wifiSignal: finiteNumber(camera.wifi_signal ?? camera.wifiSignal),
    online: typeof online === "boolean" ? online : null
  };
}

function formatOptional(value) {
  if (value == null || value === "") {
    return "-";
  }
  return String(value);
}

function formatOnline(value) {
  if (value === true) {
    return "yes";
  }
  if (value === false) {
    return "no";
  }
  return "-";
}

// Live when catch-up has no measurement yet, or the measured lag is still close to the target.
function latencyBadge(latencySeconds) {
  if (typeof latencySeconds !== "number" || !Number.isFinite(latencySeconds) || latencySeconds < 0) {
    return { text: "LIVE", lag: false };
  }
  if (latencySeconds <= 2.5) {
    return { text: "LIVE", lag: false };
  }
  return { text: `${latencySeconds.toFixed(1)}s`, lag: true };
}

function snapshotFilename(cameraId, when = new Date()) {
  const id =
    String(cameraId || "camera")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "camera";
  const stamp = when.toISOString().replace(/[:.]/g, "-");
  return `${id}-${stamp}.jpg`;
}

module.exports = {
  publicName,
  techFromDevice,
  techFromRecord,
  formatOptional,
  formatOnline,
  latencyBadge,
  snapshotFilename
};

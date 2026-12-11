"use strict";

// Public subscribe key from the open-source Vivint client. It is not an
// account credential. The login's authuser payload already carries the
// channel and user id this subscribe call needs.
const PN_SUBSCRIBE_KEY = "sub-c-6fb03d68-6a78-11e2-ae8f-12313f022c90";
const PN_CHANNEL = "PlatformChannel";
const PN_ORIGIN = "https://ps.pndsn.com";

const MAX_EVENTS = 500;
const DEFAULT_HOURS = 24;
const MAX_HOURS = 48;
const DEDUPE_SECONDS = 5;
const MIN_UNIX = 1_000_000_000;
const MAX_UNIX = 4_000_000_000;

const EVENT_TYPES = new Set(["doorbell_ring", "vivint_motion"]);

function eventsEnabled(value = process.env.VIVINT_EVENTS) {
  if (value == null || String(value).trim() === "") {
    return true;
  }
  return !["0", "false", "no", "off"].includes(String(value).trim().toLowerCase());
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseHours(value) {
  const number = finiteNumber(value);
  if (number === null) {
    return DEFAULT_HOURS;
  }
  return Math.min(MAX_HOURS, Math.max(1, number));
}

function cameraOf(value) {
  const camera = String(value ?? "").trim();
  if (!camera || camera.length > 80 || /[\u0000-\u001f<>]/.test(camera)) {
    return null;
  }
  return camera;
}

function isCameraType(value) {
  return (
    typeof value === "string" &&
    (value === "camera_device" || value.endsWith("_camera_device"))
  );
}

function sortedKeys(device) {
  return Object.keys(device).sort().join(",");
}

function classifyDeviceUpdate(device) {
  if (!device || typeof device !== "object" || Array.isArray(device)) {
    return null;
  }
  const camera = cameraOf(device._id);
  if (!camera) {
    return null;
  }
  const declared = device.t || device.act;
  if (declared && !isCameraType(declared)) {
    return null;
  }
  if (device.dng) {
    return { camera, type: "doorbell_ring" };
  }
  if (device.vdt || sortedKeys(device) === "_id,act,s" || sortedKeys(device) === "_id,deter_on_duty,t") {
    return { camera, type: "vivint_motion" };
  }
  return null;
}

function publicEvent(event) {
  return {
    camera: event.camera,
    time: event.time,
    type: event.type,
    label: event.type,
    start: event.time,
    end: event.time,
    box: null
  };
}

function eventsFromPubnub(message, nowSeconds) {
  if (!message || typeof message !== "object" || message.t !== "account_partition") {
    return [];
  }
  if (message.op === "c" || message.op === "d") {
    return [];
  }
  const devices = message.da && Array.isArray(message.da.d) ? message.da.d : [];
  const time = finiteNumber(nowSeconds);
  if (time === null || time < MIN_UNIX || time > MAX_UNIX) {
    return [];
  }
  const events = [];
  for (const device of devices) {
    const classified = classifyDeviceUpdate(device);
    if (!classified || !EVENT_TYPES.has(classified.type)) {
      continue;
    }
    events.push(publicEvent({ ...classified, time: Math.round(time) }));
  }
  return events;
}

function readBroadcastSession(authuser) {
  const user = authuser && authuser.u;
  if (!user || typeof user !== "object") {
    return null;
  }
  const userId = String(user._id ?? "").trim();
  const channel = String(user.mbc ?? "").trim();
  if (!/^[A-Za-z0-9]{1,64}$/.test(userId)) {
    return null;
  }
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(channel)) {
    return null;
  }
  return { userId, channel };
}

function subscribeUrl(session, cursor = {}) {
  const name = `${PN_CHANNEL}#${session.channel}`;
  const url = new URL(
    `${PN_ORIGIN}/v2/subscribe/${PN_SUBSCRIBE_KEY}/${encodeURIComponent(name)}/0`
  );
  url.searchParams.set("uuid", `pn-${session.userId.toUpperCase()}`);
  url.searchParams.set("tt", cursor.timetoken || "0");
  if (cursor.region) {
    url.searchParams.set("tr", String(cursor.region));
  }
  return url;
}

function parseSubscribeBody(body) {
  const cursor = body && body.t && typeof body.t === "object" ? body.t : {};
  const timetoken = typeof cursor.t === "string" && /^[0-9]{1,30}$/.test(cursor.t) ? cursor.t : null;
  const region = finiteNumber(cursor.r);
  const messages = [];
  if (body && Array.isArray(body.m)) {
    for (const item of body.m) {
      if (item && typeof item === "object" && item.d && typeof item.d === "object") {
        messages.push(item.d);
      }
    }
  }
  return {
    timetoken,
    region: region === null ? null : String(region),
    messages
  };
}

class VivintEventLog {
  constructor(options = {}) {
    this.now = options.now || (() => Date.now() / 1000);
    this.events = [];
    this.configured = false;
    this.listeners = new Set();
  }

  setConfigured(configured) {
    this.configured = Boolean(configured);
  }

  prune(now) {
    const cutoff = now - MAX_HOURS * 3600;
    this.events = this.events.filter((event) => event.time >= cutoff);
  }

  add(incoming, now = this.now()) {
    if (!Array.isArray(incoming) || incoming.length === 0) {
      return [];
    }
    this.prune(now);
    const added = [];
    for (const event of incoming) {
      if (!event || !EVENT_TYPES.has(event.type) || !cameraOf(event.camera)) {
        continue;
      }
      const duplicate = this.events.some(
        (existing) =>
          existing.camera === event.camera &&
          existing.type === event.type &&
          now - existing.time < DEDUPE_SECONDS
      );
      if (duplicate) {
        continue;
      }
      const stored = publicEvent({ camera: event.camera, type: event.type, time: Math.round(event.time) });
      this.events.push(stored);
      added.push(stored);
    }
    if (this.events.length > MAX_EVENTS) {
      this.events.splice(0, this.events.length - MAX_EVENTS);
    }
    if (added.length) {
      for (const listener of this.listeners) {
        listener(added);
      }
    }
    return added;
  }

  query(options = {}) {
    const hours = parseHours(options.hours);
    const camera = options.camera ? cameraOf(options.camera) : "";
    const now = this.now();
    this.prune(now);
    const cutoff = now - hours * 3600;
    return this.events
      .filter((event) => event.time >= cutoff && (!camera || event.camera === camera))
      .map((event) => publicEvent(event))
      .sort((a, b) => b.time - a.time || a.camera.localeCompare(b.camera));
  }

  snapshot(options) {
    return {
      configured: this.configured,
      status: this.configured ? "ok" : "not configured",
      events: this.configured ? this.query(options) : []
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    }
  });
}

async function runSubscribeLoop({ session, eventLog, fetchImpl, signal, now }) {
  let cursor = { timetoken: "0", region: null };
  const fetchFn = fetchImpl || globalThis.fetch;
  while (!signal.aborted) {
    const url = subscribeUrl(session, cursor);
    let response;
    try {
      response = await fetchFn(url, { method: "GET", signal });
    } catch {
      if (signal.aborted) {
        return;
      }
      await sleep(2000, signal);
      continue;
    }
    if (!response || response.status < 200 || response.status >= 300) {
      await sleep(2000, signal);
      continue;
    }
    let body;
    try {
      body = await response.json();
    } catch {
      await sleep(2000, signal);
      continue;
    }
    const parsed = parseSubscribeBody(body);
    if (parsed.timetoken) {
      cursor = { timetoken: parsed.timetoken, region: parsed.region };
    }
    const observed = now ? now() : Date.now() / 1000;
    const found = [];
    for (const message of parsed.messages) {
      found.push(...eventsFromPubnub(message, observed));
    }
    eventLog.add(found, observed);
  }
}

function createVivintEventService(options = {}) {
  const eventLog = new VivintEventLog({ now: options.now });
  const enabled = options.enabled !== undefined ? options.enabled : eventsEnabled(options.envValue);
  let controller = null;

  function stop() {
    if (controller) {
      controller.abort();
      controller = null;
    }
  }

  function start(session) {
    stop();
    controller = new AbortController();
    const signal = controller.signal;
    runSubscribeLoop({
      session,
      eventLog,
      fetchImpl: options.fetchImpl,
      signal,
      now: options.now
    }).catch(() => {
      if (!signal.aborted && options.logger) {
        options.logger.warn("Vivint realtime subscribe stopped");
      }
    });
  }

  return {
    enabled,
    async attachClient(client) {
      if (!enabled || !client || typeof client.getAuthUserData !== "function") {
        return false;
      }
      const session = readBroadcastSession(await client.getAuthUserData());
      if (!session) {
        return false;
      }
      eventLog.setConfigured(true);
      start(session);
      return true;
    },
    stop() {
      stop();
    },
    snapshot(query) {
      return eventLog.snapshot(query);
    },
    subscribe(listener) {
      return eventLog.subscribe(listener);
    },
    ingest(message, now) {
      if (!eventLog.configured) {
        return [];
      }
      return eventLog.add(eventsFromPubnub(message, now), now);
    }
  };
}

module.exports = {
  EVENT_TYPES,
  VivintEventLog,
  classifyDeviceUpdate,
  createVivintEventService,
  eventsEnabled,
  eventsFromPubnub,
  parseHours,
  parseSubscribeBody,
  publicEvent,
  readBroadcastSession,
  subscribeUrl
};

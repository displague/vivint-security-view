"use strict";

const MAX_EVENTS = 500;
const DEFAULT_HOURS = 24;
const MAX_HOURS = 48;

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function boxOf(value) {
  if (!Array.isArray(value) || value.length !== 4) {
    return null;
  }
  const numbers = value.map(finiteNumber);
  if (numbers.some((number) => number === null)) {
    return null;
  }
  return numbers.map((number) => Math.round(number * 1000) / 1000);
}

function labelOf(value) {
  const label = String(value || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9 _-]{0,39}$/.test(label) ? label : null;
}

function cameraOf(value) {
  const camera = String(value || "").trim();
  if (!camera || camera.length > 80 || /[\u0000-\u001f<>]/.test(camera)) {
    return null;
  }
  return camera;
}

function normalizeEvents(payload) {
  const list = Array.isArray(payload) ? payload : payload && Array.isArray(payload.events) ? payload.events : [];
  const events = [];
  for (const item of list) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const camera = cameraOf(item.camera);
    const label = labelOf(item.label);
    const start = finiteNumber(item.start);
    const end = finiteNumber(item.end);
    if (!camera || !label || start === null || end === null || end < start) {
      continue;
    }
    if (start < 1_000_000_000 || end > 4_000_000_000) {
      continue;
    }
    events.push({ camera, label, start, end, box: boxOf(item.box) });
    if (events.length >= MAX_EVENTS) {
      break;
    }
  }
  events.sort((a, b) => b.end - a.end || b.start - a.start || a.camera.localeCompare(b.camera));
  return events;
}

function parseHours(value) {
  const number = finiteNumber(value);
  if (number === null) {
    return DEFAULT_HOURS;
  }
  return Math.min(MAX_HOURS, Math.max(1, number));
}

function formatDuration(start, end) {
  const seconds = Math.round(end - start);
  if (seconds < 1) {
    return "";
  }
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function dayKey(unixSeconds) {
  const date = new Date(unixSeconds * 1000);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayLabel(key) {
  if (key === dayKey(Date.now() / 1000)) {
    return "Today";
  }
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric"
  });
}

function formatTime(unixSeconds) {
  return new Date(unixSeconds * 1000).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit"
  });
}

function cameraChoices(events, cameras) {
  const names = new Map((cameras || []).map((camera) => [String(camera.id), camera.name || camera.id]));
  for (const event of events) {
    if (!names.has(event.camera)) {
      names.set(event.camera, event.camera);
    }
  }
  return [...names.entries()].map(([id, name]) => ({ id, name }));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function renderEvents(root, events, selected) {
  root.replaceChildren();
  const visible = selected ? events.filter((event) => event.camera === selected) : events;
  if (!visible.length) {
    root.append(element("p", "events-empty", "No detection events in this window."));
    return;
  }
  let currentDay = "";
  let list = null;
  for (const event of visible) {
    const key = dayKey(event.end);
    if (key !== currentDay) {
      currentDay = key;
      root.append(element("h2", "events-day", dayLabel(key)));
      list = element("ul", "events-list");
      root.append(list);
    }
    const item = element("li", "events-item");
    const when = element("span", "events-time", formatTime(event.end));
    const label = element("span", "events-label", event.label);
    const camera = element("span", "events-camera", cameraName(event.camera, root._cameras));
    item.append(when, label, camera);
    const duration = formatDuration(event.start, event.end);
    if (duration) {
      item.append(element("span", "events-duration", duration));
    }
    list.append(item);
  }
}

function cameraName(id, cameras) {
  const match = (cameras || []).find((camera) => String(camera.id) === id);
  return match && match.name ? match.name : id;
}

function mount(root, options) {
  const hours = parseHours(options && options.hours);
  const fixed = options && options.camera ? String(options.camera) : "";
  const known = (options && options.cameras) || [];
  root._cameras = known;
  if (options && options.configured === false) {
    root.replaceChildren(element("p", "events-empty", "events source not configured"));
    return;
  }
  const chips = element("div", "events-chips");
  const list = element("div", "events-groups");
  root.replaceChildren(chips, list);
  const params = new URLSearchParams({ hours: String(hours) });
  if (fixed) {
    params.set("camera", fixed);
  }
  fetch(`/api/events?${params}`)
    .then((response) => {
      if (!response.ok) {
        throw new Error("unavailable");
      }
      return response.json();
    })
    .then((body) => {
      if (!body || body.configured === false) {
        root.replaceChildren(element("p", "events-empty", "events source not configured"));
        return;
      }
      if (body.error) {
        root.replaceChildren(element("p", "events-empty", "events source unavailable"));
        return;
      }
      const events = normalizeEvents(body);
      root._cameras = cameraChoices(events, known);
      let selected = fixed;
      if (!fixed) {
        const all = element("button", "events-chip is-on", "All");
        all.type = "button";
        all.addEventListener("click", () => {
          selected = "";
          for (const button of chips.querySelectorAll("button")) {
            button.classList.toggle("is-on", button === all);
          }
          renderEvents(list, events, "");
        });
        chips.append(all);
        for (const camera of root._cameras) {
          const button = element("button", "events-chip", camera.name);
          button.type = "button";
          button.addEventListener("click", () => {
            selected = camera.id;
            for (const item of chips.querySelectorAll("button")) {
              item.classList.toggle("is-on", item === button);
            }
            renderEvents(list, events, camera.id);
          });
          chips.append(button);
        }
      }
      renderEvents(list, events, selected);
    })
    .catch(() => {
      root.replaceChildren(element("p", "events-empty", "events source unavailable"));
    });
}

const detectionEvents = {
  MAX_EVENTS,
  DEFAULT_HOURS,
  MAX_HOURS,
  normalizeEvents,
  parseHours,
  formatDuration,
  dayKey,
  cameraChoices,
  mount
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = detectionEvents;
}
if (typeof globalThis !== "undefined") {
  globalThis.detectionEvents = detectionEvents;
}

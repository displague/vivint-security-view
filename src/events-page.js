"use strict";

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

const eventsStyle = `
.events-shell { max-width: 860px; margin: 0 auto; padding: 18px 16px 32px; }
.events-nav { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
.events-nav a, .events-drawer a.events-more {
  color: #dbe7f5; background: #12314d; border: 1px solid #2e5477;
  border-radius: 8px; text-decoration: none; padding: 8px 12px; display: inline-block;
}
.events-shell h1, .events-drawer h2.events-heading { margin: 0 0 8px; font-size: 24px; }
.events-note, .events-empty { color: #90a4bf; }
.events-chips { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
.events-chip {
  color: #dbe7f5; background: #162233; border: 1px solid #2e5477;
  border-radius: 999px; padding: 6px 10px; cursor: pointer;
}
.events-chip.is-on { background: #39d98a; color: #072013; border-color: transparent; }
.events-day { margin: 18px 0 8px; font-size: 14px; letter-spacing: 0.04em; text-transform: uppercase; color: #90a4bf; }
.events-list { list-style: none; margin: 0; padding: 0; }
.events-item {
  display: grid; grid-template-columns: 5.5rem 1fr auto auto; gap: 10px; align-items: center;
  padding: 8px 0; border-bottom: 1px solid #233246;
}
.events-label { text-transform: capitalize; }
.events-camera, .events-duration, .events-time { color: #90a4bf; }
.events-drawer { margin-top: 16px; border: 1px solid #233246; border-radius: 14px; padding: 14px; background: #0e1621; }
@media (max-width: 640px) {
  .events-item { grid-template-columns: 1fr 1fr; }
}
`;

function eventsDocument({ configured, cameras }) {
  const body = configured
    ? `<div id="detection-events"></div>
    <script src="/events-client.js"></script>
    <script>detectionEvents.mount(document.getElementById("detection-events"), ${safeJson({
      configured: true,
      hours: 24,
      cameras
    })});</script>`
    : `<p class="events-empty">events source not configured</p>`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Events</title>
    <style>
      body { margin: 0; background: #0b0f14; color: #dbe7f5; font-family: "Segoe UI", Tahoma, sans-serif; }
      ${eventsStyle}
    </style>
  </head>
  <body>
    <main class="events-shell">
      <div class="events-nav">
        <a href="/security">Security view</a>
        <a href="/">Home</a>
      </div>
      <h1>Events</h1>
      <p class="events-note">Detection metadata from the last day. No images or names.</p>
      ${body}
    </main>
  </body>
</html>`;
}

function cameraEventsDrawer({ configured, cameraId }) {
  const body = configured
    ? `<div id="camera-events"></div>
    <script src="/events-client.js"></script>
    <script>detectionEvents.mount(document.getElementById("camera-events"), ${safeJson({
      configured: true,
      camera: cameraId,
      hours: 24,
      cameras: []
    })});</script>`
    : `<p class="events-empty">events source not configured</p>`;
  return `<section class="events-drawer">
    <style>${eventsStyle}</style>
    <h2 class="events-heading">Recent events</h2>
    ${body}
    <p><a class="events-more" href="/events">All events</a></p>
  </section>`;
}

module.exports = { eventsDocument, cameraEventsDrawer, escapeHtml };

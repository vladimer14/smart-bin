const API_URL = "/api/status";
const LID_URL = "/api/lid";
const POLL_MS = 2000;
const MAX_POINTS = 60;

const el = {
  connDot: document.getElementById("connDot"),
  connText: document.getElementById("connText"),
  humidityValue: document.getElementById("humidityValue"),
  humidityBar: document.getElementById("humidityBar"),
  humidityHint: document.getElementById("humidityHint"),
  lidIcon: document.getElementById("lidIcon"),
  lidText: document.getElementById("lidText"),
  lidHint: document.getElementById("lidHint"),
  distanceValue: document.getElementById("distanceValue"),
  detectIcon: document.getElementById("detectIcon"),
  detectText: document.getElementById("detectText"),
  distanceHint: document.getElementById("distanceHint"),
  log: document.getElementById("log"),
  lastUpdate: document.getElementById("lastUpdate"),
  refreshBtn: document.getElementById("refreshBtn"),
  chart: document.getElementById("chart"),
  ownersBtn: document.getElementById("ownersBtn"),
  ownersList: document.getElementById("ownersList"),
  openLidBtn: document.getElementById("openLidBtn"),
  closeLidBtn: document.getElementById("closeLidBtn"),
  manualHint: document.getElementById("manualHint"),
};

const state = {
  online: false,
  humidity: null,
  lidOpen: null,
  distance: null,
  detected: null,
  history: [],
  demo: false,
  demoHumidity: 45,
  demoOpen: false,
  demoDistance: 40,
  demoDetected: false,
};

function logEvent(msg) {
  const li = document.createElement("li");
  const t = document.createElement("time");
  t.textContent = new Date().toLocaleTimeString();
  const s = document.createElement("span");
  s.textContent = msg;
  li.append(t, s);
  el.log.prepend(li);
  while (el.log.children.length > 60) el.log.lastChild.remove();
}

function setConnection(online, demo) {
  state.online = online;
  state.demo = demo;
  el.connDot.className = "dot " + (online ? "online" : "offline");
  el.connText.textContent = online
    ? "Connected to ESP32"
    : demo
    ? "Offline (demo mode)"
    : "Offline";
}

function renderHumidity() {
  if (state.humidity === null) return;
  const h = state.humidity;
  el.humidityValue.textContent = h.toFixed(1);
  el.humidityBar.style.width = Math.max(0, Math.min(100, h)) + "%";

  let hint = "Normal";
  if (h > 70) hint = "High — bin may be too wet, empty it";
  else if (h < 30) hint = "Low — dry conditions";
  el.humidityHint.textContent = hint + " · updated " + new Date().toLocaleTimeString();
}

function renderLid() {
  if (state.lidOpen === null) return;
  const open = state.lidOpen;
  el.lidIcon.className = "lid-icon " + (open ? "open" : "closed");
  el.lidIcon.textContent = open ? "▯" : "▭";
  el.lidText.textContent = open ? "Open" : "Closed";
  el.lidText.style.color = open ? "var(--warn)" : "var(--accent)";
  el.lidHint.textContent = open
    ? "Lid is open — waste can be added"
    : "Lid is closed — bin is sealed";
}

function renderManualMode() {
  if (typeof state.manual !== "boolean") return;
  el.manualHint.textContent = state.manual
    ? "Manual mode — lid is driven by the buttons"
    : "Auto mode — lid follows the sensor";
}

async function setLid(open) {
  const label = open ? "Open" : "Close";
  el.openLidBtn.disabled = true;
  el.closeLidBtn.disabled = true;
  if (state.demo) {
    state.lidOpen = open;
    state.manual = true;
    state.demoOpen = open;
    logEvent("Manual (demo): lid " + (open ? "opened" : "closed"));
    renderLid();
    renderManualMode();
    el.openLidBtn.disabled = false;
    el.closeLidBtn.disabled = false;
    return;
  }
  try {
    const res = await fetch(LID_URL + "?state=" + (open ? "open" : "closed"), {
      method: "POST",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    state.lidOpen = open;
    state.manual = true;
    logEvent("Manual: lid " + (open ? "opened" : "closed"));
    renderLid();
    renderManualMode();
  } catch (err) {
    logEvent("Manual " + label.toLowerCase() + " failed — ESP32 offline");
    renderManualMode();
  } finally {
    el.openLidBtn.disabled = false;
    el.closeLidBtn.disabled = false;
  }
}

function renderUltrasonic() {
  if (state.distance === null) return;
  el.distanceValue.textContent = state.distance.toFixed(1);

  const detected = state.detected === true;
  el.detectIcon.className = "lid-icon " + (detected ? "open" : "closed");
  el.detectIcon.textContent = detected ? "●" : "◎";
  el.detectText.textContent = detected ? "Object detected" : "No object";
  el.detectText.style.color = detected ? "var(--warn)" : "var(--accent)";

  el.distanceHint.textContent = detected
    ? "Object in front — lid should be open · " + new Date().toLocaleTimeString()
    : "Clear — lid should be closed · " + new Date().toLocaleTimeString();
}

function drawChart() {
  const c = el.chart;
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || 600;
  const h = 180;
  c.width = w * dpr;
  c.height = h * dpr;
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const pad = 26;
  const gw = w - pad * 2;
  const gh = h - pad * 2;

  ctx.strokeStyle = "#24333f";
  ctx.fillStyle = "#8fa3b3";
  ctx.font = "11px Consolas, monospace";
  ctx.lineWidth = 1;

  for (let i = 0; i <= 4; i++) {
    const y = pad + (gh / 4) * i;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(w - pad, y);
    ctx.stroke();
    ctx.fillText(String(100 - i * 25), 4, y + 4);
  }

  const pts = state.history;
  if (pts.length < 2) {
    ctx.fillStyle = "#8fa3b3";
    ctx.fillText("Collecting data…", pad + 8, pad + 20);
    return;
  }

  ctx.beginPath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#35c2a0";
  pts.forEach((p, i) => {
    const x = pad + (gw / (MAX_POINTS - 1)) * (MAX_POINTS - pts.length + i);
    const y = pad + gh - (Math.max(0, Math.min(100, p)) / 100) * gh;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.lineTo(pad + gw, pad + gh);
  ctx.lineTo(pad + (gw / (MAX_POINTS - 1)) * (MAX_POINTS - pts.length), pad + gh);
  ctx.closePath();
  ctx.fillStyle = "rgba(53,194,160,0.15)";
  ctx.fill();
}

function applyData(data) {
  const prevOpen = state.lidOpen;

  if (typeof data.humidity === "number" && Number.isFinite(data.humidity)) {
    state.humidity = data.humidity;
    state.history.push(data.humidity);
    if (state.history.length > MAX_POINTS) state.history.shift();
  }

  if (typeof data.lidOpen === "boolean") {
    state.lidOpen = data.lidOpen;
    if (prevOpen !== null && prevOpen !== data.lidOpen) {
      logEvent(data.lidOpen ? "Lid opened" : "Lid closed");
    }
  }

  if (typeof data.distance === "number" && Number.isFinite(data.distance)) {
    state.distance = data.distance;
  }

  if (typeof data.detected === "boolean") {
    const prev = state.detected;
    state.detected = data.detected;
    if (prev !== null && prev !== data.detected) {
      logEvent(data.detected ? "Object detected — lid opened" : "Object cleared — lid closed");
    }
  }

  if (typeof data.manual === "boolean") {
    state.manual = data.manual;
  }

  renderHumidity();
  renderLid();
  renderUltrasonic();
  renderManualMode();
  drawChart();
  el.lastUpdate.textContent = "updated " + new Date().toLocaleTimeString();
}

async function poll() {
  try {
    const res = await fetch(API_URL, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (state.demo) {
      state.demo = false;
      logEvent("Connected to ESP32");
    }
    setConnection(true, false);
    applyData(data);
  } catch (err) {
    if (!state.demo) {
      state.demo = true;
      logEvent("ESP32 unreachable — running demo data");
    }
    setConnection(false, true);
    state.demoHumidity += (Math.random() - 0.5) * 4;
    state.demoHumidity = Math.max(20, Math.min(85, state.demoHumidity));
    if (Math.random() < 0.08) state.demoOpen = !state.demoOpen;
    if (Math.random() < 0.12) state.demoDetected = !state.demoDetected;
    state.demoDistance = state.demoDetected
      ? 8 + Math.random() * 8
      : 35 + Math.random() * 25;
    if (!state.manual) state.demoOpen = state.demoDetected;
    applyData({
      humidity: +state.demoHumidity.toFixed(1),
      lidOpen: state.demoOpen,
      distance: +state.demoDistance.toFixed(1),
      detected: state.demoDetected,
      manual: state.manual === true,
    });
  }
}

el.refreshBtn.addEventListener("click", poll);
el.openLidBtn.addEventListener("click", () => setLid(true));
el.closeLidBtn.addEventListener("click", () => setLid(false));
el.ownersBtn.addEventListener("click", () => {
  const hidden = el.ownersList.classList.toggle("hidden");
  el.ownersBtn.textContent = hidden ? "Show owners" : "Hide owners";
});
window.addEventListener("resize", drawChart);

logEvent("Smart Bin dashboard started");
poll();
setInterval(poll, POLL_MS);
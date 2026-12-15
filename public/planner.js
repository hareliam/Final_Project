/* Start-By Planner
   Works backward from each due date so you know the day to START, not just the day it is due.
   Everything is stored in this browser (localStorage). No accounts, no server. */

const STORE_KEY = "startby.v1";
const BUFFER_DAYS = 1; // finish one day early so a problem the night before is not a disaster

let state = load();
let timer = null; // { id, endsAt, intervalId }

/* ---------- storage ---------- */
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && Array.isArray(s.tasks)) {
        return { perDay: Number(s.perDay) || 45, tasks: s.tasks };
      }
    }
  } catch (e) { /* storage blocked: run in memory */ }
  return { perDay: 45, tasks: [] };
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}

/* ---------- dates (all local, whole days) ---------- */
function dayKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function parseDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function todayKey() { return dayKey(new Date()); }
function diffDays(aKey, bKey) { // b - a in whole days
  const a = parseDay(aKey), b = parseDay(bKey);
  return Math.round((b - a) / 86400000);
}
function addDays(key, n) {
  const d = parseDay(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}
function prettyDay(key) {
  return parseDay(key).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
function fmtMin(min) {
  min = Math.round(min);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/* ---------- the planning math ---------- */
function plan(task, today) {
  const remaining = Math.max(0, task.estMin - task.doneMin);
  const perDay = state.perDay;
  const daysLeft = diffDays(today, task.due);                 // 0 = due today
  const sessionsTotal = Math.max(1, Math.ceil(task.estMin / perDay));
  const startBy = addDays(task.due, -(sessionsTotal + BUFFER_DAYS));
  const sessionsNeeded = Math.ceil(remaining / perDay);
  const workDays = Math.max(0, daysLeft - BUFFER_DAYS);       // days I can work before the buffer day
  let status;
  if (remaining === 0) status = "done";
  else if (daysLeft < 0) status = "overdue";
  else if (sessionsNeeded > workDays) status = "behind";      // not enough days left at this pace
  else if (sessionsNeeded === workDays) status = "today";     // today is the last day I can start on pace
  else status = "later";
  const needPerDay = workDays > 0 ? Math.ceil(remaining / workDays) : remaining;
  const todayMin = status === "later" || status === "done" ? 0 : Math.min(remaining, perDay);
  return { remaining, daysLeft, startBy, sessionsNeeded, workDays, needPerDay, status, todayMin };
}

/* ---------- rendering ---------- */
const $ = (id) => document.getElementById(id);
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function badgeText(p) {
  switch (p.status) {
    case "done": return "Finished";
    case "overdue": return "Overdue";
    case "behind": return "Behind pace";
    case "today": return "Start today";
    default: return "Not yet";
  }
}

function nudge(task, p) {
  switch (p.status) {
    case "done": return "Done. Nice work.";
    case "overdue": return "This is past due. Finish what you can and tell your instructor if it is worth a conversation.";
    case "behind":
      return p.workDays > 0
        ? `You are behind your pace. To still finish a day early you need about ${fmtMin(p.needPerDay)} a day for ${p.workDays} day${p.workDays === 1 ? "" : "s"}.`
        : `Due ${p.daysLeft === 0 ? "today" : "tomorrow"}. Work on it now: ${fmtMin(p.remaining)} left.`;
    case "today": return `Today is your start day. Plan ${fmtMin(p.todayMin)} now so the work stays small.`;
    default: return `You do not have to start yet. Start by ${prettyDay(p.startBy)}. Starting early is allowed though.`;
  }
}

function render() {
  const today = todayKey();
  const items = state.tasks
    .map((t) => ({ t, p: plan(t, today) }))
    .sort((a, b) => {
      const aDone = a.p.status === "done", bDone = b.p.status === "done";
      if (aDone !== bDone) return aDone ? 1 : -1;
      return a.t.due.localeCompare(b.t.due);
    });

  // summary
  const active = items.filter((x) => x.p.status !== "done");
  const todayTotal = active.reduce((n, x) => n + x.p.todayMin, 0);
  const behind = active.filter((x) => x.p.status === "behind" || x.p.status === "overdue").length;
  $("sumToday").textContent = fmtMin(todayTotal);
  $("sumActive").textContent = String(active.length);
  $("sumBehind").textContent = String(behind);

  // average lead time (evidence for "did it work?")
  const started = state.tasks.filter((t) => t.startedOn);
  if (started.length) {
    const avg = started.reduce((n, t) => n + diffDays(t.startedOn, t.due), 0) / started.length;
    $("sumLead").textContent = `${avg.toFixed(1)} days`;
  } else {
    $("sumLead").textContent = "-";
  }

  const list = $("tasks");
  if (!items.length) {
    list.innerHTML = '<div class="empty">No assignments yet. Add one above and the planner will tell you the day to start.</div>';
    return;
  }
  list.innerHTML = items.map(({ t, p }) => {
    const pct = Math.min(100, Math.round((t.doneMin / t.estMin) * 100));
    const started = t.startedOn ? `Started ${prettyDay(t.startedOn)}` : "Not started";
    const canWork = p.status !== "done";
    return `
      <article class="task s-${p.status}" data-id="${t.id}">
        <div class="top">
          <span class="name">${esc(t.name)}</span>
          <span class="badge ${p.status}">${badgeText(p)}</span>
        </div>
        <div class="meta">Due ${prettyDay(t.due)} &middot; ${fmtMin(t.estMin)} total &middot; ${fmtMin(p.remaining)} left &middot; start by ${prettyDay(p.startBy)} &middot; ${started}</div>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Progress on ${esc(t.name)}"><i style="width:${pct}%"></i></div>
        <p class="nudge">${esc(nudge(t, p))}</p>
        <div class="actions">
          ${canWork ? `<button class="btn small" data-act="ten">Just start: 10 minutes</button>
          <button class="btn small ghost" data-act="log">Log time</button>
          <button class="btn small ghost" data-act="finish">Mark finished</button>` : ""}
          <button class="btn small ghost" data-act="del" aria-label="Delete ${esc(t.name)}">Delete</button>
        </div>
      </article>`;
  }).join("");
}

/* ---------- actions ---------- */
function logTime(id, minutes) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || !(minutes > 0)) return;
  if (!t.startedOn) t.startedOn = todayKey();
  t.doneMin = Math.min(t.estMin, t.doneMin + minutes);
  save();
  render();
}

function addTask(name, due, hours) {
  const estMin = Math.max(10, Math.round(hours * 60));
  state.tasks.push({
    id: String(Date.now()) + Math.random().toString(36).slice(2, 6),
    name: name.trim(),
    due,
    estMin,
    doneMin: 0,
    startedOn: null,
  });
  save();
  render();
}

/* 10-minute starter: the whole point is lowering the cost of beginning */
function startTimer(id, minutes) {
  stopTimer(false);
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  const endsAt = Date.now() + minutes * 60000;
  timer = { id, minutes, endsAt, intervalId: setInterval(tick, 250) };
  $("timerName").textContent = t.name;
  $("timerbar").classList.add("on");
  tick();
}
function tick() {
  if (!timer) return;
  const left = Math.max(0, timer.endsAt - Date.now());
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  $("clock").textContent = `${m}:${String(s).padStart(2, "0")}`;
  if (left <= 0) finishTimer();
}
function finishTimer() {
  if (!timer) return;
  const { id, minutes } = timer;
  clearInterval(timer.intervalId);
  timer = null;
  $("timerbar").classList.remove("on");
  logTime(id, minutes);
  alertDone();
}
function stopTimer(logElapsed) {
  if (!timer) return;
  const { id, minutes, endsAt } = timer;
  clearInterval(timer.intervalId);
  timer = null;
  $("timerbar").classList.remove("on");
  if (logElapsed) {
    const elapsed = Math.max(0, minutes - (endsAt - Date.now()) / 60000);
    logTime(id, Math.round(elapsed));
  }
}
function alertDone() {
  const n = $("note");
  n.textContent = "10 minutes logged. You started, which is the hard part. Keep going or stop here.";
  n.hidden = false;
  setTimeout(() => { n.hidden = true; }, 8000);
}

/* ---------- wiring ---------- */
document.addEventListener("DOMContentLoaded", () => {
  $("today").textContent = prettyDay(todayKey());
  $("perDay").value = state.perDay;
  $("dueInput").min = todayKey();

  $("addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("nameInput").value;
    const due = $("dueInput").value;
    const hours = parseFloat($("hoursInput").value);
    if (!name.trim() || !due || !(hours > 0)) return;
    addTask(name, due, hours);
    e.target.reset();
    $("hoursInput").value = "3";
  });

  $("perDay").addEventListener("change", (e) => {
    const v = Math.round(Number(e.target.value));
    state.perDay = v >= 10 && v <= 480 ? v : 45;
    e.target.value = state.perDay;
    save();
    render();
  });

  $("tasks").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const id = btn.closest(".task").dataset.id;
    const act = btn.dataset.act;
    if (act === "ten") startTimer(id, 10);
    else if (act === "log") {
      const v = prompt("How many minutes did you just work on this?", "30");
      const n = Math.round(Number(v));
      if (n > 0) logTime(id, n);
    } else if (act === "finish") {
      const t = state.tasks.find((x) => x.id === id);
      if (t) logTime(id, t.estMin - t.doneMin);
    } else if (act === "del") {
      const t = state.tasks.find((x) => x.id === id);
      if (t && confirm(`Delete "${t.name}"?`)) {
        state.tasks = state.tasks.filter((x) => x.id !== id);
        save();
        render();
      }
    }
  });

  $("timerStop").addEventListener("click", () => stopTimer(true));
  $("timerCancel").addEventListener("click", () => stopTimer(false));
  render();
});

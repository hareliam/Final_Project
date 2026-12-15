/* Start-By Planner
   Works backward from each due date so you know the day to START, not just the day it is due.
   It also learns from assignments you already finished: if you usually take twice as long as you
   guess, it tells you so before you plan.
   Everything is stored in this browser (localStorage). No accounts, no server. */

const STORE_KEY = "startby.v1";
const BUFFER_DAYS = 1; // finish one day early so a problem the night before is not a disaster
const TYPES = ["Homework", "Essay or paper", "Quiz or exam prep", "Project", "Reading", "Other"];
const MIN_FOR_TYPE = 2; // need this many past guesses of one type before trusting a type-specific factor

let state = load();
let timer = null;      // { id, minutes, endsAt, intervalId }
let pendingRaw = null; // original guess (minutes) when the user clicked "Use this"

/* ---------- storage ---------- */
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && Array.isArray(s.tasks)) {
        return {
          perDay: Number(s.perDay) || 45,
          tasks: s.tasks,
          history: Array.isArray(s.history) ? s.history : [],
        };
      }
    }
  } catch (e) { /* storage blocked: run in memory */ }
  return { perDay: 45, tasks: [], history: [] };
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}
function newId() { return String(Date.now()) + Math.random().toString(36).slice(2, 6); }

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
  return Math.round((parseDay(bKey) - parseDay(aKey)) / 86400000);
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
function roundTo5(min) { return Math.max(10, Math.round(min / 5) * 5); }

/* ---------- learning from history ---------- */
/* Returns a suggested time for a new assignment, or null if there is no history to learn from.
   1) If past assignments of this type (or any type) include a guess, scale the new guess by
      total actual time / total guessed time.
   2) Otherwise, if there are past assignments of this type, use their average actual time. */
function predict(type, guessMin) {
  const withGuess = state.history.filter((h) => h.guessMin > 0);
  const sameType = withGuess.filter((h) => h.type === type);
  const pool = sameType.length >= MIN_FOR_TYPE ? sameType : withGuess;
  if (pool.length) {
    const factor = pool.reduce((n, h) => n + h.actualMin, 0) / pool.reduce((n, h) => n + h.guessMin, 0);
    return {
      kind: "factor",
      factor,
      n: pool.length,
      scope: pool === sameType ? `"${type}" assignments` : "assignments",
      minutes: roundTo5(guessMin * factor),
    };
  }
  const typed = state.history.filter((h) => h.type === type);
  if (typed.length) {
    const avg = typed.reduce((n, h) => n + h.actualMin, 0) / typed.length;
    return { kind: "avg", n: typed.length, minutes: roundTo5(avg) };
  }
  return null;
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
    case "done": return task.savedToHistory
      ? "Done, and saved to your history."
      : "Done. Save it to your history so the planner learns how long it really took.";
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
  } else {
    list.innerHTML = items.map(({ t, p }) => {
      const pct = Math.min(100, Math.round((t.doneMin / t.estMin) * 100));
      const startedTxt = t.startedOn ? `Started ${prettyDay(t.startedOn)}` : "Not started";
      const canWork = p.status !== "done";
      const typeTxt = t.type ? `${esc(t.type)} &middot; ` : "";
      return `
      <article class="task s-${p.status}" data-id="${t.id}">
        <div class="top">
          <span class="name">${esc(t.name)}</span>
          <span class="badge ${p.status}">${badgeText(p)}</span>
        </div>
        <div class="meta">${typeTxt}Due ${prettyDay(t.due)} &middot; ${fmtMin(t.estMin)} total &middot; ${fmtMin(p.remaining)} left &middot; start by ${prettyDay(p.startBy)} &middot; ${startedTxt}</div>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Progress on ${esc(t.name)}"><i style="width:${pct}%"></i></div>
        <p class="nudge">${esc(nudge(t, p))}</p>
        <div class="actions">
          ${canWork ? `<button class="btn small" data-act="ten">Just start: 10 minutes</button>
          <button class="btn small ghost" data-act="log">Log time</button>
          <button class="btn small ghost" data-act="finish">Mark finished</button>` : ""}
          ${!canWork && !t.savedToHistory ? '<button class="btn small" data-act="save">Save to my history</button>' : ""}
          <button class="btn small ghost" data-act="del" aria-label="Delete ${esc(t.name)}">Delete</button>
        </div>
      </article>`;
    }).join("");
  }
  renderHistory();
  updateHint();
}

function renderHistory() {
  const h = state.history;
  const withGuess = h.filter((x) => x.guessMin > 0);
  if (withGuess.length) {
    const factor = withGuess.reduce((n, x) => n + x.actualMin, 0) / withGuess.reduce((n, x) => n + x.guessMin, 0);
    const word = factor > 1.05 ? `${factor.toFixed(1)}× as long as you expect`
      : factor < 0.95 ? `${factor.toFixed(1)}× of what you expect (you overestimate)`
      : "about as long as you expect";
    $("insight").textContent = `Across ${withGuess.length} assignment${withGuess.length === 1 ? "" : "s"} with a guess, your work takes ${word}.`;
  } else {
    $("insight").textContent = h.length ? "Add the time you guessed for past assignments too and the planner can correct your estimates." : "";
  }
  if (!h.length) {
    $("history").innerHTML = '<div class="empty" style="margin-top:12px">No past assignments yet. Add a few and your estimates get more accurate.</div>';
    return;
  }
  $("history").innerHTML = h.map((x) => {
    const took = fmtMin(x.actualMin);
    const detail = x.guessMin > 0
      ? `Guessed ${fmtMin(x.guessMin)}, took ${took} (${(x.actualMin / x.guessMin).toFixed(1)}×)`
      : `Took ${took}`;
    return `<div class="hist-row" data-hid="${x.id}">
      <div><div class="what">${esc(x.name)}</div><div class="sub">${esc(x.type)} &middot; ${detail}</div></div>
      <button class="btn small ghost" data-hdel="${x.id}" aria-label="Delete ${esc(x.name)} from history">Delete</button>
    </div>`;
  }).join("");
}

/* live suggestion under the add form */
function updateHint() {
  const hint = $("hint");
  const type = $("typeInput").value;
  const hours = parseFloat($("hoursInput").value);
  if (pendingRaw !== null) {
    hint.className = "hint good";
    hint.innerHTML = `<span>Using your adjusted time. You originally guessed ${esc(fmtMin(pendingRaw))}.</span><button type="button" class="btn small ghost" id="hintUndo">Undo</button>`;
    return;
  }
  if (!state.history.length) {
    hint.className = "hint";
    hint.textContent = "Tip: add assignments you already finished below, and I will correct your time guesses based on how long things really take you.";
    return;
  }
  if (!(hours > 0)) { hint.className = "hint"; hint.textContent = ""; return; }
  const guessMin = hours * 60;
  const pred = predict(type, guessMin);
  if (!pred) {
    hint.className = "hint";
    hint.textContent = "No history for this type of assignment yet, so I will use your guess as is.";
    return;
  }
  hint.className = "hint good";
  const text = pred.kind === "factor"
    ? `Based on ${pred.n} past ${pred.scope}, you usually take ${pred.factor.toFixed(1)}× your guess. Suggested time: ${fmtMin(pred.minutes)}.`
    : `Your ${pred.n} past "${esc(type)}" assignment${pred.n === 1 ? "" : "s"} averaged ${fmtMin(pred.minutes)}.`;
  hint.innerHTML = `<span>${text}</span><button type="button" class="btn small" id="hintUse" data-min="${pred.minutes}">Use ${esc(fmtMin(pred.minutes))}</button>`;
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

function addTask(name, type, due, hours) {
  const estMin = Math.max(10, Math.round(hours * 60));
  const guessMin = pendingRaw !== null ? pendingRaw : estMin; // what the user first thought, before any adjustment
  state.tasks.push({
    id: newId(),
    name: name.trim(),
    type,
    due,
    estMin,
    guessMin,
    doneMin: 0,
    startedOn: null,
    savedToHistory: false,
  });
  pendingRaw = null;
  save();
  render();
}

function addHistory(name, type, guessHours, actualHours) {
  const actualMin = Math.round(actualHours * 60);
  if (!name.trim() || !(actualMin > 0)) return false;
  state.history.push({
    id: newId(),
    name: name.trim().slice(0, 80),
    type: TYPES.includes(type) ? type : "Other",
    guessMin: guessHours > 0 ? Math.round(guessHours * 60) : null,
    actualMin,
  });
  save();
  return true;
}

function saveTaskToHistory(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  const def = (t.estMin / 60).toFixed(2).replace(/\.?0+$/, "");
  const v = prompt(`Roughly how many hours did "${t.name}" actually take in total?`, def);
  const hours = parseFloat(v);
  if (!(hours > 0)) return;
  addHistory(t.name, t.type || "Other", t.guessMin / 60, hours);
  t.savedToHistory = true;
  save();
  render();
  showNote("Saved. Your next estimates will use this.");
}

/* simple CSV: name,type,estimated_hours,actual_hours (header row optional) */
function splitCsvLine(line) {
  return line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim().replace(/^"(.*)"$/, "$1").replace(/""/g, '"'));
}
function importCsv(text) {
  let added = 0, skipped = 0;
  text.split(/\r?\n/).forEach((line) => {
    if (!line.trim()) return;
    const c = splitCsvLine(line);
    const actual = parseFloat(c[3]);
    if (c.length < 4 || !(actual > 0)) { skipped++; return; }
    const type = TYPES.find((t) => t.toLowerCase() === (c[1] || "").toLowerCase()) || "Other";
    const guess = parseFloat(c[2]);
    if (addHistory(c[0], type, guess, actual)) added++; else skipped++;
  });
  render();
  return { added, skipped };
}

/* 10-minute starter: the whole point is lowering the cost of beginning */
function startTimer(id, minutes) {
  stopTimer(false);
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  timer = { id, minutes, endsAt: Date.now() + minutes * 60000, intervalId: setInterval(tick, 250) };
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
  showNote("10 minutes logged. You started, which is the hard part. Keep going or stop here.");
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
let noteTimeout = null;
function showNote(msg) {
  const n = $("note");
  n.textContent = msg;
  n.hidden = false;
  clearTimeout(noteTimeout);
  noteTimeout = setTimeout(() => { n.hidden = true; }, 8000);
}

/* ---------- wiring ---------- */
document.addEventListener("DOMContentLoaded", () => {
  const typeOptions = TYPES.map((t) => `<option>${t}</option>`).join("");
  $("typeInput").innerHTML = typeOptions;
  $("hType").innerHTML = typeOptions;
  $("today").textContent = prettyDay(todayKey());
  $("perDay").value = state.perDay;
  $("dueInput").min = todayKey();

  $("addForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("nameInput").value;
    const due = $("dueInput").value;
    const hours = parseFloat($("hoursInput").value);
    if (!name.trim() || !due || !(hours > 0)) return;
    addTask(name, $("typeInput").value, due, hours);
    e.target.reset();
    $("hoursInput").value = "3";
    updateHint();
  });
  ["hoursInput", "typeInput"].forEach((id) => {
    $(id).addEventListener("input", () => { pendingRaw = null; updateHint(); });
  });
  $("hint").addEventListener("click", (e) => {
    const use = e.target.closest("#hintUse");
    const undo = e.target.closest("#hintUndo");
    if (use) {
      pendingRaw = Math.round(parseFloat($("hoursInput").value) * 60);
      $("hoursInput").value = String(Math.round((Number(use.dataset.min) / 60) * 100) / 100);
      updateHint();
    } else if (undo && pendingRaw !== null) {
      $("hoursInput").value = String(Math.round((pendingRaw / 60) * 100) / 100);
      pendingRaw = null;
      updateHint();
    }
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
    } else if (act === "save") {
      saveTaskToHistory(id);
    } else if (act === "del") {
      const t = state.tasks.find((x) => x.id === id);
      if (t && confirm(`Delete "${t.name}"?`)) {
        state.tasks = state.tasks.filter((x) => x.id !== id);
        save();
        render();
      }
    }
  });

  $("histForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const ok = addHistory($("hName").value, $("hType").value, parseFloat($("hGuess").value), parseFloat($("hActual").value));
    if (ok) {
      e.target.reset();
      render();
      showNote("Saved to your history.");
    }
  });
  $("history").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-hdel]");
    if (!btn) return;
    state.history = state.history.filter((x) => x.id !== btn.dataset.hdel);
    save();
    render();
  });
  $("csvFile").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const { added, skipped } = importCsv(String(reader.result));
      showNote(`Imported ${added} assignment${added === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} line${skipped === 1 ? "" : "s"} (header or missing hours)` : ""}.`);
      e.target.value = "";
    };
    reader.readAsText(file);
  });

  $("timerStop").addEventListener("click", () => stopTimer(true));
  $("timerCancel").addEventListener("click", () => stopTimer(false));
  render();
});

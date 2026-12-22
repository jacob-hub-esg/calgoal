"use strict";
// Calgoal — app logic. Exercise data lives in data.js, animations in anim.js and moves.js.
// Everything a person enters is saved on this phone. (Saved data and backups keep the old
// internal name "rung-by-rung" so nothing is lost.)

const LS_KEY = "rung-state-v2";
const app = document.getElementById("app");
// True inside the installed Android app (Capacitor), false in a browser.
const NATIVE = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
const CAN_DOWNLOAD = NATIVE || (typeof Blob !== "undefined" && "download" in document.createElement("a"));
const DEFAULT_DAYS = Object.keys(DAYS).map(k => ({ key: k, label: DAYS[k].label }));
const EXTRA_COLORS = ["var(--d4)", "var(--d5)", "var(--d6)"];
const MAX_DAYS = 6, LOG_CAP = 60;

// ---------- helpers ----------
const str = (v, n) => String(v ?? "").trim().slice(0, n);
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(es|s)$/, "");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const uniq = a => [...new Set(a)];
const cleanNum = v => Math.max(0, Math.min(9999, Math.round(Number(v) || 0)));
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s));

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, msg.length > 60 ? 4800 : 2800);
}

const dateOf = s => new Date(s + "T12:00:00");
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
function today() { return iso(new Date()); }
function shiftDate(s, n) { const d = dateOf(s); d.setDate(d.getDate() + n); return iso(d); }
function daysAgo(s) { return Math.round((dateOf(today()) - dateOf(s)) / 86400000); }
function fmtDate(s) { const d = dateOf(s); return isNaN(d) ? s : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }); }
function fmtAgo(s) { const n = daysAgo(s); return n <= 0 ? "today" : n === 1 ? "yesterday" : n < 30 ? `${n} days ago` : "on " + fmtDate(s); }
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- state ----------
// setup:   false until the first-time setup is finished
// days:    the training days, in order            plan:   exercise ids on each day, in order
// levels:  current step per exercise              custom: exercises the person wrote
// names / targets: the person's own names and targets, laid over the built-in ones
// logs:    sessions per exercise                  ups:    history of level changes
// skillsSeen: unlocked skills already shown on the Skills screen
// drafts:  sets typed but not saved yet, so closing the app mid-exercise loses nothing
// kit / exp: answers from setup (equipment, experience), used to pick exercises and starting levels
function blankState() {
  const plan = {};
  for (const d of DEFAULT_DAYS) plan[d.key] = DAYS[d.key].list.slice();
  return { setup: false, days: DEFAULT_DAYS.map(d => ({ key: d.key, label: d.label })), plan, levels: {}, custom: {}, names: {}, targets: {}, logs: {}, ups: [], backupAt: "", snooze: "", skillsSeen: [], drafts: {}, kit: "", exp: "" };
}
let state = blankState();
let exCache = new Map();

function normalizeState(raw) {
  if (raw && raw.app === "rung-by-rung" && raw.state) raw = raw.state;
  const s = blankState();
  if (!raw || typeof raw !== "object") return s;
  // Anything saved before the setup screens existed counts as already set up.
  s.setup = raw.setup !== false;

  if (raw.custom && typeof raw.custom === "object") {
    for (const [id, e] of Object.entries(raw.custom)) {
      if (!/^c-[a-z0-9-]{1,60}$/.test(id) || !e || !Array.isArray(e.steps)) continue;
      const steps = e.steps.filter(x => Array.isArray(x) && x[0]).slice(0, 10).map(x => [str(x[0], 70), str(x[1], 40), str(x[2], 220)]);
      if (!steps.length) continue;
      if (Object.values(EX).some(b => norm(b.name) === norm(e.name || steps[0][0]))) continue;
      s.custom[id] = {
        name: str(e.name, 70) || steps[0][0], focus: str(e.focus, 80),
        start: Math.min(Math.max(0, Number(e.start) | 0), steps.length - 1), steps,
        related: Array.isArray(e.related) ? e.related.map(r => str(r, 70)).slice(0, 5) : [],
        alts: Array.isArray(e.alts) ? e.alts.map(a => str(a, 60)).filter(Boolean).slice(0, 4) : []
      };
    }
  }
  const known = id => !!(EX[id] || CATALOG[id] || s.custom[id]);
  const stepsOf = id => (EX[id] || CATALOG[id] || s.custom[id]).steps;

  if (Array.isArray(raw.days)) {
    const seen = new Set(), list = [];
    for (const d of raw.days) {
      const key = d && String(d.key || "");
      if (!/^[a-z0-9]{1,10}$/.test(key) || seen.has(key) || list.length >= MAX_DAYS) continue;
      seen.add(key);
      list.push({ key, label: str(d.label, 16) || (DAYS[key] ? DAYS[key].label : "Day " + (list.length + 1)) });
    }
    if (list.length) s.days = list;
  }
  s.plan = {};
  for (const { key } of s.days) {
    if (raw.plan && Array.isArray(raw.plan[key])) s.plan[key] = uniq(raw.plan[key].map(String)).filter(known);
    // Older saves listed only the exercises added on top of the standard plan.
    else if (DAYS[key]) s.plan[key] = uniq([...DAYS[key].list, ...(raw.adds && Array.isArray(raw.adds[key]) ? raw.adds[key].map(String) : [])]).filter(known);
    else s.plan[key] = [];
  }

  if (raw.levels && typeof raw.levels === "object") {
    for (const [id, v] of Object.entries(raw.levels)) if (known(id) && Number.isInteger(v)) s.levels[id] = v;
  }
  if (raw.names && typeof raw.names === "object") {
    for (const [id, v] of Object.entries(raw.names)) if (known(id) && str(v, 60)) s.names[id] = str(v, 60);
  }
  if (raw.targets && typeof raw.targets === "object") {
    for (const [id, o] of Object.entries(raw.targets)) {
      if (!known(id) || !o || typeof o !== "object") continue;
      const out = {};
      for (const [i, v] of Object.entries(o)) if (stepsOf(id)[i] && parseTarget(str(v, 40))) out[i] = str(v, 40);
      if (Object.keys(out).length) s.targets[id] = out;
    }
  }
  if (raw.logs && typeof raw.logs === "object") {
    for (const [id, arr] of Object.entries(raw.logs)) {
      if (!known(id) || !Array.isArray(arr)) continue;
      const list = arr.filter(l => l && Array.isArray(l.sets) && l.sets.length && isDate(l.d)).slice(-LOG_CAP).map(l => ({
        d: l.d, step: Math.max(0, Number(l.step) | 0),
        sets: l.sets.slice(0, 6).map(n => Math.max(0, Math.min(9999, Math.round(Number(n) || 0))))
      }));
      if (list.length) s.logs[id] = list;
    }
  }
  if (raw.drafts && typeof raw.drafts === "object") {
    for (const [id, dr] of Object.entries(raw.drafts)) {
      if (!known(id) || !dr || !isDate(dr.d) || !Array.isArray(dr.sets)) continue;
      const sets = dr.sets.slice(0, 6).map(v => v == null || v === "" ? null : cleanNum(v));
      if (sets.some(v => v != null)) s.drafts[id] = { d: dr.d, step: Math.max(0, Number(dr.step) | 0), sets };
    }
  }
  if (Array.isArray(raw.ups)) {
    s.ups = raw.ups.filter(u => u && known(u.id) && isDate(u.d) && Number.isInteger(u.from) && Number.isInteger(u.to)).slice(-100)
      .map(u => ({ d: u.d, id: String(u.id), from: u.from, to: u.to }));
  }
  if (isDate(raw.backupAt)) s.backupAt = raw.backupAt;
  if (isDate(raw.snooze)) s.snooze = raw.snooze;
  if (KITS[raw.kit]) s.kit = raw.kit;
  if (["new", "some", "lots"].includes(raw.exp)) s.exp = raw.exp;
  if (Array.isArray(raw.skillsSeen)) s.skillsSeen = uniq(raw.skillsSeen.map(String)).filter(id => SKILLS.some(k => k.id === id));
  return s;
}

function persist() {
  exCache = new Map();
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch (e) { toast("Couldn't save. Your phone may be low on storage."); }
}

// ---------- targets ----------
// Reads a target like "3 × 8", "3 × 30–45s", "2 × 2 min", "3 × 5 → 3 × 10", "3 × 6 per side"
function parseTarget(t) {
  const parts = String(t || "").split("→");
  const seg = parts.pop().split(",")[0].trim();
  const m = seg.match(/^(?:(\d+)\s*[×xX]\s*)?(\d+)(?:\s*[–—-]\s*(\d+))?\s*(min|sec|s)?\b/i);
  if (!m) return null;
  const mult = m[4] && /^min/i.test(m[4]) ? 60 : 1;
  const per = (seg.match(/per (side|arm|leg)/i) || [])[1] || "";
  let lo = Number(m[2]) * mult;
  const from = parts.length ? parts[0].match(/(\d+)\s*[×xX]\s*(\d+)/) : null;
  if (from) lo = Math.min(lo, Number(from[2]) * mult);
  return { sets: Math.min(Math.max(Number(m[1]) || 1, 1), 6), lo, goal: Number(m[3] || m[2]) * mult, unit: m[4] ? "s" : "reps", per: per.toLowerCase() };
}
function fmtGoal(tg) {
  const v = tg.unit === "s" ? (tg.goal >= 120 && tg.goal % 60 === 0 ? tg.goal / 60 + " min" : tg.goal + "s") : tg.goal + " reps";
  return v + (tg.per ? " per " + tg.per : "");
}
function unitLabel(tg) { return (tg.unit === "s" ? "seconds" : "reps") + (tg.per ? " per " + tg.per : "") + " in each set"; }
// The target in plain words, e.g. "3 sets of 5 to 10 reps. Start at 5 and build up to 10."
function explainTarget(raw) {
  const tg = parseTarget(raw);
  if (!tg) return "";
  const secs = tg.unit === "s", per = tg.per ? ` per ${tg.per}` : "";
  const word = /\d\s*steps?\b/i.test(raw) ? "step" : "rep";
  const amount = v => secs ? (v >= 120 && v % 60 === 0 ? `${v / 60} minutes` : `${v} seconds`) : plural(v, word);
  const sets = secs ? plural(tg.sets, "hold") : plural(tg.sets, "set");
  let s = tg.lo < tg.goal ? `${sets} of ${tg.lo} to ${amount(tg.goal)}${per}. Start at ${tg.lo} and build up to ${tg.goal}.` : `${sets} of ${amount(tg.goal)}${per}.`;
  const tail = String(raw).split("→").pop().split(",").slice(1).join(",");
  const down = tail.match(/(\d+)s down/i), hold = tail.match(/(\d+)s hold/i);
  if (down) s += ` Lower for ${down[1]} seconds on each rep.`;
  if (hold) s += ` Pause for ${hold[1]} seconds on each rep.`;
  return s;
}
function bestSets(tg, vals) { const top = [...vals].sort((a, b) => b - a).slice(0, tg.sets); while (top.length < tg.sets) top.push(0); return top; }
function evaluate(tg, vals) {
  const top = bestSets(tg, vals);
  if (top.every(v => v >= tg.goal)) return "ready";
  if (top[0] < tg.lo * 0.5) return "hard";
  return "keep";
}

// ---------- lookups ----------
const dayKeys = () => state.days.map(d => d.key);
function dayLabel(k) { const d = state.days.find(x => x.key === k); return d ? d.label : DAYS[k] ? DAYS[k].label : "Day"; }
const withDay = label => /\bday\b/i.test(label) ? label : label + " day";
const dayName = k => withDay(dayLabel(k));
function dayColor(k) { return DAYS[k] ? `var(--${k})` : EXTRA_COLORS[(parseInt(String(k).slice(1), 10) || 0) % EXTRA_COLORS.length]; }
const dayHeading = label => `<em>${esc(label)}</em>${/\bday\b/i.test(label) ? "" : " day"}`;

function baseEx(id) { return EX[id] || CATALOG[id] || state.custom[id] || null; }
// The exercise as the person sees it: their own name and targets laid over the built-in ones.
function getEx(id) {
  const b = baseEx(id);
  if (!b) return null;
  const nm = state.names[id], tg = state.targets[id];
  if (!nm && !tg) return b;
  let m = exCache.get(id);
  if (!m) { m = Object.assign({}, b, { name: nm || b.name, steps: b.steps.map((s, i) => tg && tg[i] ? [s[0], tg[i], s[2]] : s) }); exCache.set(id, m); }
  return m;
}
function dayList(d) { return (state.plan[d] || []).filter(id => baseEx(id)); }
function daysOf(id) { return dayKeys().filter(d => dayList(d).includes(id)); }
function planIds() { return uniq(dayKeys().flatMap(dayList)); }
function isAdded(id) { return !Object.keys(DAYS).some(d => DAYS[d].list.includes(id)); }
function lvl(id) { const e = baseEx(id), v = state.levels[id]; return Number.isInteger(v) && v >= 0 && v < e.steps.length ? v : e.start; }
function setLevel(id, n) {
  const from = lvl(id);
  if (n === from) return;
  commitDraft(id);
  state.levels[id] = n;
  state.ups = state.ups.concat({ d: today(), id, from, to: n }).slice(-100);
  persist();
}

// ---------- equipment and starting levels ----------
function needOf(id) { for (const [k, ids] of Object.entries(NEEDS)) if (ids.includes(id)) return k; return ""; }
// No answer saved (people who set up before this question existed): assume a park, so nothing is hidden.
function kitHas(kit) { return (KITS[kit] || KITS.park).has; }
function fits(id, kit) { const n = needOf(id); return !n || kitHas(kit).includes(n); }
function needNote(id, kit) { return fits(id, kit) ? "" : "Needs " + NEED_LABEL[needOf(id)]; }
function levelFor(id, exp) { const e = baseEx(id); return exp === "new" ? 0 : exp === "lots" ? Math.min(e.start + 1, e.steps.length - 1) : e.start; }
// The level an exercise starts at when it's added: the one it already has, or one that matches the setup answer.
function startLevel(id) { return Number.isInteger(state.levels[id]) ? lvl(id) : levelFor(id, state.exp || "some"); }
// A list to choose from: every id listed, the first `max` that suit the equipment ticked.
function pickFrom(ids, kit, max) { const on = new Set(); for (const id of ids) if (on.size < max && fits(id, kit)) on.add(id); return { order: ids.slice(), on }; }

// Every name the search knows: plan exercises and their steps first, then other names, then ready-made ladders.
function buildIndex() {
  const idx = new Map();
  const put = (name, id, step) => { const k = norm(name); if (k && !idx.has(k)) idx.set(k, { name, id, step }); };
  const plan = planIds();
  for (const id of plan) put(getEx(id).name, id, -1);
  for (const id of plan) getEx(id).steps.forEach((s, i) => put(s[0], id, i));
  for (const [name, [id, step]] of Object.entries(ALIASES)) if (getEx(id)) put(name, id, step);
  const others = Object.keys(CATALOG).filter(id => !plan.includes(id));
  for (const id of others) put(CATALOG[id].name, id, -1);
  for (const id of others) CATALOG[id].steps.forEach((s, i) => put(s[0], id, i));
  return idx;
}

// ---------- session log ----------
function latestLog(id) { const l = state.logs[id]; return l && l.length ? l[l.length - 1] : null; }
function stepLogs(id, c) { return (state.logs[id] || []).filter(l => l.step === c); }
function doneToday(id) { const l = latestLog(id); return !!l && l.d === today(); }
// One entry per exercise, step and day: saving again on the same day updates it.
function saveLog(id, vals, step = lvl(id), d = today()) {
  const list = (state.logs[id] || []).slice();
  const same = list.find(l => l.d === d && l.step === step);
  if (same) same.sets = vals;
  else {
    let i = list.length;
    while (i > 0 && list[i - 1].d > d) i--;
    list.splice(i, 0, { d, step, sets: vals });
  }
  state.logs[id] = list.slice(-LOG_CAP);
  // Logging an earlier day must not touch what's being typed today.
  if (state.drafts[id] && state.drafts[id].d === d) delete state.drafts[id];
  persist();
}
// Typed numbers are kept as a draft from the first keystroke. A draft turns into a log entry when it's
// saved, when the person moves on to something else, or the next time the app opens on a later day.
function draftFor(id) { const dr = state.drafts[id]; return dr && dr.d === today() && dr.step === lvl(id) ? dr : null; }
function commitDraft(id) {
  const dr = state.drafts[id];
  if (!dr) return null;
  const vals = dr.sets.filter(v => v != null);
  if (baseEx(id) && vals.length) { saveLog(id, vals, dr.step, dr.d); return vals; }
  delete state.drafts[id];
  persist();
  return null;
}
// Where the person stands on their current step:
// "none" (nothing logged), "hard", "keep", "once" (target hit in the latest session), "ready" (two sessions in a row).
function standing(id) {
  const e = getEx(id), c = lvl(id), tg = parseTarget(e.steps[c][1]), logs = stepLogs(id, c);
  if (!logs.length || !tg) return "none";
  const v = evaluate(tg, logs[logs.length - 1].sets);
  if (v !== "ready") return v;
  const prev = logs[logs.length - 2];
  return prev && evaluate(tg, prev.sets) === "ready" ? "ready" : "once";
}
function isReady(id) { return standing(id) === "ready" && !!getEx(id).steps[lvl(id) + 1]; }

function verdictHTML(id) {
  const e = getEx(id), c = lvl(id), logs = stepLogs(id, c);
  const last = latestLog(id);
  if (!last || last.step !== c) return "";
  const tg = parseTarget(e.steps[c][1]);
  if (!tg) return `<div class="verdict"><b>Saved</b><span>This step has no target, so Calgoal can't judge it. Open the step in the progression and tap Change target.</span></div>`;
  const st = standing(id), next = e.steps[c + 1], prev = e.steps[c - 1];
  const setsWord = tg.sets === 1 ? "your set" : `all ${tg.sets} sets`;
  const sum = l => l.sets.reduce((a, b) => a + b, 0);
  let cmp = "";
  if (logs.length > 1) {
    const d = sum(logs[logs.length - 1]) - sum(logs[logs.length - 2]), u = tg.unit === "s" ? "second" : "rep";
    cmp = d > 0 ? ` That's ${plural(d, u)} more in total than the session before.` : d < 0 ? ` That's ${plural(-d, u)} fewer in total than the session before.` : " Same total as the session before.";
  }
  if (st === "ready" || st === "once") {
    if (!next) return `<div class="verdict ready"><b>Target reached</b><span>You reached ${fmtGoal(tg)} on ${setsWord}. This is the top of the ladder, so keep progressing with more reps, a slower tempo or added weight.</span></div>`;
    if (st === "once") return `<div class="verdict ready"><b>Target reached</b><span>You reached ${fmtGoal(tg)} on ${setsWord}.${cmp} Do it again next session and you're ready to move up.</span></div>`;
    return `<div class="verdict ready"><b>Ready to move up</b>
      <span>You reached ${fmtGoal(tg)} on ${setsWord}, two sessions in a row. Next step: ${esc(next[0])}${next[1] ? ` (${esc(next[1])})` : ""}.</span>
      <button class="btn" data-level="${c + 1}">Move up to ${esc(next[0])}</button></div>`;
  }
  if (st === "hard") return `<div class="verdict hard"><b>This step looks too hard for now</b>
    <span>${prev ? `Consider dropping back to ${esc(prev[0])}${prev[1] ? ` (${esc(prev[1])})` : ""} and coming back once that feels solid.` : `Stay here and build up slowly. Shorter sets with clean form are fine.`}</span>
    ${prev ? `<button class="btn ghost" data-level="${c - 1}">Drop back to ${esc(prev[0])}</button>` : ""}</div>`;
  const top = bestSets(tg, last.sets);
  const hits = top.filter(x => x >= tg.goal).length;
  const inRange = tg.goal > tg.lo && top.every(x => x >= tg.lo);
  return `<div class="verdict"><b>Stay on this step</b><span>${inRange ? "You're in the working range. " : ""}${hits} of ${plural(tg.sets, "set")} reached ${fmtGoal(tg)}.${cmp}</span></div>`;
}

// What the log form shows. `prev` is the last session before today: its numbers appear as grey hints only,
// so nothing counts as done until the person types it or taps "Same as last time".
function logInfo(id) {
  const c = lvl(id), tg = parseTarget(getEx(id).steps[c][1]), logs = stepLogs(id, c), t = today();
  const now = logs.find(l => l.d === t) || null, prev = logs.filter(l => l.d < t).pop() || null, draft = draftFor(id);
  const vals = draft ? draft.sets : now ? now.sets : [];
  const n = Math.min(6, Math.max(tg ? tg.sets : 3, vals.length, prev ? prev.sets.length : 0));
  return { c, tg, now, prev, draft, vals, n };
}
const setInputs = () => [...document.querySelectorAll("#logform input[type=number]")];
function logFormHTML(id, inWorkout) {
  const { tg, prev, vals, n } = logInfo(id), secs = !!tg && tg.unit === "s";
  const cols = n === 4 ? 2 : Math.min(n, 3);
  return `<form class="log" id="logform" novalidate autocomplete="off">
      <div class="k">Today's sets${tg ? ` · ${secs ? "seconds" : "reps"}${tg.per ? " per " + tg.per : ""}` : ""}</div>
      <div class="sets" style="--cols:${cols}">${Array.from({ length: n }, (_, i) => `<div class="set">
          <label for="set-${i + 1}">Set ${i + 1}</label>
          <input id="set-${i + 1}" type="number" inputmode="numeric" enterkeyhint="${i + 1 < n ? "next" : "done"}" min="0" max="9999" value="${vals[i] != null ? vals[i] : ""}" placeholder="${prev && prev.sets[i] != null ? prev.sets[i] : ""}">
          <div class="nudge"><button type="button" data-inc="-1" data-i="${i}" aria-label="Set ${i + 1}: less">−</button><button type="button" data-inc="1" data-i="${i}" aria-label="Set ${i + 1}: more">+</button></div>
        </div>`).join("")}</div>
      <p class="note" id="log-hint"></p>
      <div class="btns">${inWorkout ? "" : `<button class="btn primary" type="submit" id="log-save">Save</button>`}
        ${prev ? `<button class="btn ghost" type="button" data-same>Same as last time</button>` : ""}
        ${secs ? `<div id="timer" class="timer"><button class="btn ghost" type="button" data-timer>Time a set</button></div>` : ""}</div>
    </form>`;
}
// Keeps the hint, ticks and buttons in step with what's typed, without redrawing the form.
function refreshLog() {
  const id = ctxId(), form = document.getElementById("logform");
  if (!id || !form) return;
  const { tg, now, prev, draft } = logInfo(id), inputs = setInputs(), any = inputs.some(i => i.value !== "");
  inputs.forEach((inp, i) => {
    const ok = !!tg && inp.value !== "" && Number(inp.value) >= tg.goal;
    inp.closest(".set").classList.toggle("ok", ok);
    inp.closest(".set").querySelector("label").textContent = `Set ${i + 1}${ok ? " ✓" : ""}`;
  });
  document.getElementById("log-hint").textContent = draft ? (now ? "Changed. Save to update today's entry." : "Kept on your phone as you type. Save when you've finished your sets.")
    : now ? "Saved for today. Change a number to update it."
    : prev ? `Grey numbers are from ${fmtAgo(prev.d)}. Type what you do today.`
    : `Type the ${tg ? unitLabel(tg) : "reps or seconds in each set"}.`;
  const same = form.querySelector("[data-same]"); if (same) same.hidden = any;
  const save = document.getElementById("log-save");
  if (save) { save.disabled = !draft; save.textContent = now ? "Update" : "Save"; }
  const main = document.getElementById("wk-main");
  if (main) {
    const mode = draft ? "save" : now ? "next" : "skip";
    main.dataset.mode = mode;
    main.className = "btn big " + (mode === "skip" ? "ghost" : "primary");
    main.textContent = mode === "save" ? (now ? "Update" : "Save") : mode === "next" ? main.dataset.next : main.dataset.skip;
  }
}
function keepDraft() {
  const id = ctxId();
  if (!id) return;
  const sets = setInputs().map(i => i.value.trim() === "" ? null : cleanNum(i.value));
  if (sets.some(v => v != null)) state.drafts[id] = { d: today(), step: lvl(id), sets }; else delete state.drafts[id];
  persist();
  refreshLog();
}
function submitLog() {
  const id = ctxId(), vals = setInputs().filter(i => i.value.trim() !== "").map(i => cleanNum(i.value));
  if (!id) return;
  if (!vals.length) { const f = setInputs()[0]; if (f) f.focus(); return; }
  killTimer();
  saveLog(id, vals);
  if (document.activeElement) document.activeElement.blur();
  rerender();
  const v = app.querySelector(".verdict");
  if (v) v.scrollIntoView({ block: "nearest", behavior: REDUCE_MOTION ? "auto" : "smooth" });
  const note = unlockNote();
  if (note) toast(note);
}

function logListHTML(id) {
  const logs = state.logs[id];
  if (!logs || !logs.length) return "";
  const e = getEx(id);
  const rows = logs.map((l, i) => ({ l, i })).slice(-12).reverse();
  return `<section class="sect"><h2>Your log</h2><p>Latest first. A tick means every set hit the target.</p>
    <ul class="loglist">${rows.map(({ l, i }) => {
      const s = e.steps[l.step], tg = s && parseTarget(s[1]), ok = tg && evaluate(tg, l.sets) === "ready";
      return `<li><span class="dt">${esc(fmtDate(l.d))}</span>
        <span class="what">${esc(s ? s[0] : "Step " + (l.step + 1))}${s && s[1] ? `<small>Target ${esc(tg ? fmtGoal(tg) : s[1])}</small>` : ""}</span>
        <span class="vals${ok ? " hit" : ""}">${l.sets.join(" · ")}${tg && tg.unit === "s" ? "s" : ""}${ok ? " ✓" : ""}</span>
        <button class="del" data-dellog="${i}" aria-label="Delete this entry">×</button></li>`;
    }).join("")}</ul></section>`;
}

// Bars for the last sessions on the current step: one group per session, one bar per set, with the target line.
function chartHTML(id) {
  const e = getEx(id), c = lvl(id), tg = parseTarget(e.steps[c][1]);
  const logs = stepLogs(id, c).slice(-8);
  if (!tg || logs.length < 2) return "";
  const W = 320, H = 150, L = 30, R = 8, T = 14, B = 24;
  const maxV = Math.max(tg.goal, ...logs.flatMap(l => l.sets)) * 1.12;
  const y = v => T + (H - T - B) * (1 - v / maxV);
  const gw = (W - L - R) / logs.length;
  const unit = tg.unit === "s" ? "s" : "";
  const groups = logs.map((l, gi) => {
    const sets = l.sets.slice(0, 6), bw = Math.min(10, (gw - 10) / sets.length - 2), total = sets.length * (bw + 2) - 2;
    const x0 = L + gi * gw + (gw - total) / 2;
    const bars = sets.map((v, si) => { const top = y(v), h = Math.max(1.5, H - B - top); return `<rect class="c-bar" x="${(x0 + si * (bw + 2)).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(3, bw / 2).toFixed(1)}"/>`; }).join("");
    const label = logs.length <= 5 || gi % 2 === (logs.length - 1) % 2 ? `<text class="c-txt" x="${(L + gi * gw + gw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(fmtDate(l.d))}</text>` : "";
    return `<g class="c-group" data-tip="${esc(fmtDate(l.d))}: ${l.sets.join(" · ")}${unit}" tabindex="0"><rect class="c-hit" x="${(L + gi * gw).toFixed(1)}" y="${T}" width="${gw.toFixed(1)}" height="${H - T - B}"/>${bars}</g>${label}`;
  }).join("");
  const last = logs[logs.length - 1];
  const best = Math.max(...logs.flatMap(l => l.sets));
  return `<section class="sect"><h2>Progress on this step</h2>
    <p>Each group is one session and each bar is a set. The dashed line is the target.</p>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sets per session on ${esc(e.steps[c][0])}, target ${esc(fmtGoal(tg))}">
      <line class="c-axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>
      ${H - B - y(tg.goal) > 12 ? `<text class="c-txt" x="${L - 6}" y="${H - B + 3}" text-anchor="end">0</text>` : ""}
      <line class="c-goal" x1="${L}" x2="${W - R}" y1="${y(tg.goal).toFixed(1)}" y2="${y(tg.goal).toFixed(1)}"/>
      <text class="c-txt" x="${L - 6}" y="${(y(tg.goal) + 3).toFixed(1)}" text-anchor="end">${tg.goal}</text>
      ${groups}
    </svg></div>
    <p class="note" id="chart-tip">Latest: ${last.sets.join(" · ")}${unit}. Best set so far: ${best}${unit}. Tap a session for its numbers.</p></section>`;
}

// ---------- rendering ----------
let currentDay = dayKeys()[0];
let openStep = null, editTarget = -1, renaming = false;

function paint(key) { document.body.style.setProperty("--day", dayColor(key)); }
function renderTabs() {
  const nav = document.querySelector(".tabs");
  nav.classList.toggle("many", state.days.length > 3);
  nav.style.setProperty("--n", state.days.length);
  nav.innerHTML = state.days.map(d => `<button class="tab" data-day="${d.key}" aria-current="${d.key === currentDay}">${esc(d.label)}</button>`).join("")
    + (state.days.length < MAX_DAYS ? `<button class="tab addtab" data-newday aria-label="Add a training day" title="Add a training day">+</button>` : "");
}
function setDay(d) {
  if (!state.plan[d]) d = dayKeys()[0];
  currentDay = d;
  paint(d);
  document.querySelectorAll(".tab").forEach(t => t.setAttribute("aria-current", String(t.dataset.day === d)));
}

function meter(id) {
  const n = getEx(id).steps.length, c = lvl(id);
  let s = "";
  for (let i = 0; i < n; i++) s += `<i class="${i <= c ? "on" : ""}"></i>`;
  return `<span class="meter" aria-hidden="true">${s}</span>`;
}

function needsBackup() {
  const n = Object.values(state.logs).reduce((a, l) => a + l.length, 0);
  if (n < 5 || (state.snooze && today() < state.snooze)) return false;
  return !state.backupAt || daysAgo(state.backupAt) >= 30;
}

function renderDay(d) {
  setDay(d);
  d = currentDay;
  const list = dayList(d), done = list.filter(doneToday).length;
  app.innerHTML = `
    <div class="dayhead">
      <h1>${dayHeading(dayLabel(d))}</h1>
      <p>${list.length ? `${plural(list.length, "exercise")} in your order.${done ? ` ${done} done today.` : ""}` : "No exercises on this day yet. Add one below, or browse the library."}</p>
    </div>
    ${needsBackup() ? `<div class="remind"><span><b>Back up your progress.</b> It's stored only on this phone${state.backupAt ? `, and your last backup was ${fmtAgo(state.backupAt)}` : " and hasn't been backed up yet"}.</span>
      <div class="btns"><button class="btn primary" data-backup>Back up now</button><button class="btn ghost" data-snooze>Later</button></div></div>` : ""}
    ${list.length && !Object.keys(state.logs).length ? `<div class="tip"><b>First workout?</b> Warm up for 5 minutes first. Rest 1–2 minutes between sets, and end a set when your form starts to break. Train about 3 days a week, with a rest day in between.</div>` : ""}
    ${list.length ? `<button class="btn primary big wide" data-workout>${!done ? "Start workout" : done === list.length ? "All done today. Review workout" : `Continue workout (${done} of ${list.length} done)`}</button>` : ""}
    <div>
      <ol class="list">
        ${list.map((id, i) => {
          const e = getEx(id), c = lvl(id), s = e.steps[c], logs = stepLogs(id, c), last = logs[logs.length - 1];
          const tg = parseTarget(s[1]), u = tg && tg.unit === "s" ? "s" : "";
          const dr = draftFor(id);
          const lastTxt = dr ? `<b class="today">In progress:</b> ${dr.sets.map(v => v == null ? "–" : v).join(" · ")}` : !last ? (state.logs[id] && state.logs[id].length ? "Not logged at this level yet" : "") : last.d === today() ? `<b class="today">✓ Today:</b> ${last.sets.join(" · ")}${u}` : `Last: ${last.sets.join(" · ")}${u}, ${fmtAgo(last.d)}`;
          return `<li><button class="row" data-go="${esc(id)}">
            <span class="n">${i + 1}</span>
            <span class="txt"><span class="name">${esc(e.name)}${isAdded(id) ? "<small>Added</small>" : ""}</span>
            <span class="lvl"><strong>${esc(s[0])}</strong>${s[1] ? ` · ${esc(s[1])}` : ""}</span>
            ${lastTxt || isReady(id) ? `<span class="last">${lastTxt}${isReady(id) ? `<span class="ready-pill">Ready to move up</span>` : ""}</span>` : ""}</span>
            ${meter(id)}
          </button></li>`;
        }).join("")}
      </ol>
      <button class="addrow" data-add><span>+</span> Add an exercise to ${esc(dayName(d))}</button>
    </div>
    <p class="note">Tap an exercise for its progression, animation and log. Everything is saved on this phone.</p>
    <div class="footbtns"><button class="btn ghost" data-editplan>Change my plan</button><button class="btn ghost" data-backup>Backup and data</button></div>`;
}

// ---------- animations and videos ----------
const REDUCE_MOTION = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
function animId(id, i) {
  const m = typeof STEP_ANIM !== "undefined" && STEP_ANIM[id];
  return m && m[i] && typeof MOVES !== "undefined" && MOVES[m[i]] ? m[i] : null;
}
function demoHTML(id, i, cls) {
  const a = animId(id, i);
  if (!a) return "";
  const name = getEx(id).steps[i][0];
  return `<div class="demo ${cls}" data-anim="${a}" data-label="${esc(name)}"${/\bstill\b/.test(cls) ? ` aria-hidden="true"` : REDUCE_MOTION ? ` role="button" tabindex="0" title="Tap to play"` : ""}></div>`;
}
// Animations marked "still" show one frame, so a screen full of them stays calm and light.
function mountDemos(scope) {
  if (typeof CalAnim === "undefined") return;
  scope.querySelectorAll(".demo[data-anim]").forEach(el => {
    if (el.firstChild) return;
    const still = REDUCE_MOTION || el.classList.contains("still");
    el._ctl = CalAnim.mount(el, MOVES[el.dataset.anim], { label: "Animation of " + el.dataset.label, paused: still, at: still ? CalAnim.peak(MOVES[el.dataset.anim]) : 0 });
  });
}
// A YouTube search for the step. Steps like "Assisted, partial range" get the exercise name in front.
function videoHref(e, i) {
  const s = e.steps[i][0];
  let q = s.replace(/,/g, "");
  const head = norm(s.split(",")[0]), main = norm(e.name.split(" ")[0]);
  if ((s.includes(",") && !head.includes(main)) || /^(lift and hold|single-leg on a step|slow single-leg|loaded single-leg)$/i.test(s)) q = e.name + " " + q;
  return "https://www.youtube.com/results?search_query=" + encodeURIComponent(q + " exercise");
}
const videoLink = (e, i) => `<a class="vid" href="${videoHref(e, i)}" target="_blank" rel="noopener"><span aria-hidden="true">▶</span> Watch a video</a>`;

function ladderHTML(e, c, interactive, id) {
  return `<ol class="ladder">${e.steps.map((s, i) => {
    const cls = i < c ? "done" : i === c ? "cur" : "";
    if (!interactive) return `<li class="${cls}"><div class="rung"><span class="i">${i + 1}</span><span class="nm">${esc(s[0])}</span><span class="tg">${esc(s[1])}</span>${s[2] ? `<span class="cue">${esc(s[2])}</span>` : ""}</div></li>`;
    const open = i === openStep;
    const own = !!(state.targets[id] && state.targets[id][i]);
    return `<li class="${cls}"><button class="rung" data-step="${i}" aria-expanded="${open}">
        <span class="i">${i + 1}</span><span class="nm">${esc(s[0])}</span><span class="tg">${esc(s[1])}${own ? " · yours" : ""}</span>
      </button>
      ${open ? `<div class="open-body">${demoHTML(id, i, "step-demo")}${s[2] ? `<p>${esc(s[2])}</p>` : ""}${explainTarget(s[1]) ? `<p class="plain">${esc(explainTarget(s[1]))}</p>` : ""}
        <div class="btns">${i === c
          ? `<span class="yours">Your level</span>`
          : `<button class="setbtn" data-set="${i}">Set as my level</button>`}${videoLink(e, i)}</div>
        ${editTarget === i ? `<div class="tgt-edit"><label for="tg-in">Target for this step</label>
            <div class="btns"><input id="tg-in" type="text" value="${esc(s[1])}" maxlength="40" autocomplete="off"><button class="btn primary" data-savetarget="${i}">Save</button>${own ? `<button class="btn ghost" data-resettarget="${i}">Use the original</button>` : ""}</div>
            <p class="note">Write it like 3 × 10, 3 × 30s or 3 × 6 per side. An x works for ×.</p><p class="err" id="tg-err" hidden></p></div>`
          : `<button class="linkbtn tap" data-edittarget="${i}">Change target</button>`}
        </div>` : ""}
    </li>`;
  }).join("")}</ol>`;
}

function relatedHTML(e, selfId, clickable) {
  const rel = (e.related || []).filter(r => r !== selfId && getEx(r) && daysOf(r).length);
  const alts = e.alts || [];
  if (!rel.length && !alts.length) return "";
  return `${rel.length ? `<div class="related">${rel.map(r => {
      const inner = `${esc(getEx(r).name)} <small>· ${daysOf(r).map(d => esc(dayLabel(d))).join(", ")}</small>`;
      return clickable ? `<button class="rel" data-go="${esc(r)}">${inner}</button>` : `<span class="rel">${inner}</span>`;
    }).join("")}</div>` : ""}
    ${alts.length ? `<ul class="alts" aria-label="Other options">${alts.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}`;
}

// The training card, shared by the workout and the exercise page: what to do, today's sets, the verdict, then how to do it.
function trainHTML(id, inWorkout) {
  const e = getEx(id), c = lvl(id), n = e.steps.length, cur = e.steps[c], nxt = e.steps[c + 1];
  const demo = demoHTML(id, c, "now-demo"), tg = parseTarget(cur[1]), plain = explainTarget(cur[1]);
  const { now, draft } = logInfo(id), last = latestLog(id);
  let verdict = verdictHTML(id);
  if (verdict && !now && last) verdict = verdict.replace(/^<div class="verdict[^"]*">/, m => `${m}<small class="when">From your session ${fmtAgo(last.d)}</small>`);
  // Being ready to move up matters before the first set, not after the last one.
  const early = !now && !draft && isReady(id);
  return `<section class="now" aria-label="Your current level">
      <div class="now-top${demo ? " has-demo" : ""}">${demo}
        <div class="now-info"><div class="k">Level ${c + 1} of ${n}</div>
        ${inWorkout ? "" : `<div class="big">${esc(cur[0])}</div>`}
        <div class="tgt">${esc(cur[1])}</div>
        ${plain ? `<p class="plain">${esc(plain)}</p>` : ""}</div>
      </div>
      ${early ? verdict : ""}
      ${logFormHTML(id, inWorkout)}
      ${early ? "" : verdict}
      <div class="how"><div class="k">How to do it</div>
        ${cur[2] ? `<p>${esc(cur[2])}</p>` : ""}${videoLink(e, c)}
        <p class="note">${nxt
        ? `Next step: ${esc(nxt[0])}${nxt[1] ? ` (${esc(nxt[1])})` : ""}. ${tg ? `Move up after every set reaches ${fmtGoal(tg)} in two sessions in a row.` : `Move up once you can do every set with clean form.`}`
        : `Top of this ladder. Keep progressing with more reps, a slower tempo or added weight.`}</p></div>
    </section>`;
}

let exTab = "log";
const EX_TABS = [["log", "Log"], ["steps", "Progression"], ["history", "History"]];
function renderEx(id) {
  const e = getEx(id), ds = daysOf(id);
  setDay(ds.includes(currentDay) ? currentDay : ds[0]);
  if (openStep === null) openStep = -1;
  let body = "";
  if (exTab === "steps") {
    body = `<section class="sect">
        <h2>Progression</h2>
        <p>Easiest first. Tap a step to see how it's done, set it as your level or change its target.</p>
        ${ladderHTML(e, lvl(id), true, id)}
      </section>
      ${unlocksHTML(id)}`;
  } else if (exTab === "history") {
    body = chartHTML(id) + logListHTML(id) || `<div class="tip"><b>Nothing logged yet.</b> Your sessions show up here once you save one. After two on the same step, you also get a chart.</div>`;
  } else {
    const rel = relatedHTML(e, id, true);
    body = `${trainHTML(id, false)}
      ${rel ? `<section class="sect"><h2>Related</h2><p>Exercises in your plan that train the same pattern or support this one.</p>${rel}</section>` : ""}
      <details class="manage" ${renaming ? "open" : ""}><summary>Rename or remove</summary>
        ${renaming ? `<div class="field"><label for="nm-in">Name of this exercise</label>
          <div class="btns"><input id="nm-in" type="text" value="${esc(e.name)}" maxlength="60" autocomplete="off"><button class="btn primary" data-savename>Save</button>${state.names[id] ? `<button class="btn ghost" data-resetname>Use the original</button>` : ""}</div></div>` : ""}
        <div class="btns">${renaming ? "" : `<button class="btn ghost" data-rename>Rename</button>`}${ds.map(d => `<button class="btn ghost" data-remove="${d}">Remove from ${esc(dayName(d))}</button>`).join("")}</div>
        <p class="note">A removed exercise keeps its level and log, and you can add it back any time.</p>
      </details>`;
  }
  app.innerHTML = `
    <button class="back" data-back>← ${esc(dayName(currentDay))}</button>
    <div class="exhead">
      ${e.focus ? `<p class="eyebrow">${esc(e.focus)}</p>` : ""}
      <h1>${esc(e.name)}</h1>
      ${ds.length > 1 || isAdded(id) ? `<div class="days">${ds.map(d => `<span class="chip" style="--c:${dayColor(d)}">${esc(dayName(d))}</span>`).join("")}${isAdded(id) ? `<span class="chip">Added by you</span>` : ""}</div>` : ""}
    </div>
    <div class="seg" role="group" aria-label="Sections">${EX_TABS.map(([k, t]) => `<button data-extab="${k}" aria-pressed="${exTab === k}">${t}</button>`).join("")}</div>
    ${body}`;
  mountDemos(app);
  refreshLog();
}

// ---------- workout: the whole day in one pass ----------
function workoutStart(day) {
  const i = dayList(day).findIndex(id => !doneToday(id));
  location.hash = `workout-${day}-${i < 0 ? "done" : i}`;
}
function renderWorkout(day, pos) {
  setDay(day);
  const list = dayList(day);
  const i = pos === "done" ? list.length : Number(pos);
  if (i >= list.length) { renderWorkoutDone(day, list); return; }
  const id = list[i], e = getEx(id), more = i + 1 < list.length;
  app.innerHTML = `
    <div class="wk-prog"><div class="wk-line"><button class="back" data-back>← End workout</button><span class="k">${esc(dayLabel(day))} · ${i + 1} of ${list.length}</span></div>
      <div class="wk-bar" aria-hidden="true">${list.map((x, k) => `<i class="${doneToday(x) ? "on" : ""}${k === i ? " cur" : ""}"></i>`).join("")}</div></div>
    <div class="exhead"><p class="eyebrow">${esc(e.name)}</p><h1>${esc(e.steps[lvl(id)][0])}</h1></div>
    ${trainHTML(id, true)}
    <button class="linkbtn tap" data-go="${esc(id)}">See all steps and history</button>
    <div class="wkfoot"><div class="wrap">
      <button class="btn big ghost" ${i > 0 ? `data-wk="${i - 1}"` : "disabled"}>Back</button>
      <button class="btn big ghost" id="wk-main" data-to="${more ? i + 1 : "done"}" data-next="${more ? `Next: ${esc(getEx(list[i + 1]).name)}` : "Finish"}" data-skip="${more ? "Skip" : "Skip and finish"}">Skip</button>
    </div></div>`;
  mountDemos(app);
  refreshLog();
}
function renderWorkoutDone(day, list) {
  const done = list.filter(doneToday);
  const tag = id => {
    if (!doneToday(id)) return `<span class="tag">Skipped</span>`;
    const st = standing(id), e = getEx(id), c = lvl(id);
    if (st === "ready" && e.steps[c + 1]) return `<button class="btn small good" data-levelfor="${esc(id)}">Move up to ${esc(e.steps[c + 1][0])}</button>`;
    if (st === "ready" || st === "once") return `<span class="tag good">Target reached</span>`;
    if (st === "hard") return `<span class="tag warn">Too hard for now</span>`;
    return `<span class="tag">Keep going</span>`;
  };
  app.innerHTML = `
    <button class="back" data-back>← ${esc(dayName(day))}</button>
    <div class="exhead"><p class="eyebrow">${esc(dayName(day))}</p><h1>${done.length === list.length ? "Workout done" : done.length ? "Workout so far" : "Nothing logged yet"}</h1></div>
    <p class="lead">You logged ${done.length} of ${plural(list.length, "exercise")} today.</p>
    <ul class="sumlist">${list.map((id, k) => {
      const e = getEx(id), l = latestLog(id), tg = l && e.steps[l.step] && parseTarget(e.steps[l.step][1]);
      return `<li><button class="sum-main" data-wk="${k}"><b>${esc(e.name)}</b>
        <span>${doneToday(id) ? `${esc(e.steps[l.step] ? e.steps[l.step][0] : "")} · ${l.sets.join(" · ")}${tg && tg.unit === "s" ? "s" : ""}` : "Not logged"}</span></button>${tag(id)}</li>`;
    }).join("")}</ul>
    <div class="btns"><button class="btn primary" data-back>Back to ${esc(dayName(day))}</button><button class="btn ghost" data-progress>See my progress</button></div>`;
}

// ---------- hold timer ----------
let tm = null;
const firstEmpty = () => { const a = setInputs(), i = a.findIndex(x => x.value === ""); return i < 0 ? a.length - 1 : i; };
function killTimer() {
  if (!tm) return;
  clearInterval(tm.iv);
  if (tm.lock && tm.lock.release) tm.lock.release().catch(() => {});
  tm = null;
}
function timerIdle() {
  const box = document.getElementById("timer");
  if (box) box.innerHTML = `<button class="btn ghost" type="button" data-timer>Time ${setInputs().some(i => i.value !== "") ? "the next set" : "a set"}</button>`;
}
function startTimer() {
  const id = ctxId(), box = document.getElementById("timer");
  if (!id || !box) return;
  const tg = parseTarget(getEx(id).steps[lvl(id)][1]);
  const setNo = firstEmpty();
  killTimer();
  tm = { goal: tg ? tg.goal : 0, t0: Date.now() + 3000, hit: false, setNo, running: false };
  if (navigator.wakeLock && navigator.wakeLock.request) navigator.wakeLock.request("screen").then(l => { if (tm) tm.lock = l; else l.release(); }).catch(() => {});
  box.innerHTML = `<div class="t-panel"><div class="t-sub" id="t-sub">Set ${setNo + 1} · get ready</div><div class="t-num" id="t-num" aria-live="off">3</div>
    <div class="btns"><button class="btn primary" type="button" data-tstop disabled>Stop</button><button class="btn ghost" type="button" data-tcancel>Cancel</button></div></div>`;
  const tick = () => {
    const num = document.getElementById("t-num"), sub = document.getElementById("t-sub");
    if (!tm || !num) { killTimer(); return; }
    const now = Date.now();
    if (now < tm.t0) { num.textContent = Math.ceil((tm.t0 - now) / 1000); return; }
    if (!tm.running) {
      tm.running = true;
      if (navigator.vibrate) navigator.vibrate(80);
      box.querySelector("[data-tstop]").disabled = false;
      sub.textContent = `Set ${tm.setNo + 1}${tm.goal ? ` · target ${tm.goal}s` : ""}`;
    }
    const s = Math.floor((now - tm.t0) / 1000);
    num.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    if (tm.goal && s >= tm.goal && !tm.hit) {
      tm.hit = true;
      num.classList.add("hit");
      sub.textContent = `Set ${tm.setNo + 1} · target reached`;
      if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    }
  };
  tm.iv = setInterval(tick, 200);
  tick();
}
function stopTimer(keep) {
  if (!tm) return;
  const secs = Math.max(1, Math.floor((Date.now() - tm.t0) / 1000)), setNo = tm.setNo, ran = tm.running;
  killTimer();
  if (keep && ran) {
    const inp = setInputs()[setNo];
    if (inp) { inp.value = secs; keepDraft(); }
  }
  timerIdle();
}

// ---------- progress ----------
// Which day was trained on each date, judged by the exercises logged that date.
function trainedDates() {
  const tally = new Map();
  for (const [id, logs] of Object.entries(state.logs)) {
    const ds = daysOf(id);
    for (const l of logs) {
      if (!tally.has(l.d)) tally.set(l.d, {});
      const o = tally.get(l.d);
      for (const d of ds.length ? ds : ["?"]) o[d] = (o[d] || 0) + 1;
    }
  }
  const out = new Map();
  for (const [d, o] of tally) out.set(d, Object.entries(o).sort((a, b) => b[1] - a[1])[0][0]);
  return out;
}
const weekStart = s => shiftDate(s, -((dateOf(s).getDay() + 6) % 7));
// The day to open on: the one after the day trained most recently (or the same one, if that was today).
function suggestDay() {
  const m = trainedDates(), keys = dayKeys();
  if (!m.size) return keys[0];
  const last = [...m.keys()].sort().pop(), k = m.get(last);
  if (!keys.includes(k)) return keys[0];
  return last === today() ? k : keys[(keys.indexOf(k) + 1) % keys.length];
}

function renderProgress() {
  setDay(currentDay);
  const m = trainedDates(), t = today(), ws = weekStart(t);
  const thisWeek = [...m.keys()].filter(d => d >= ws).length;
  let streak = 0;
  for (let w = ws; ; w = shiftDate(w, -7)) {
    const any = [...m.keys()].some(d => d >= w && d < shiftDate(w, 7));
    if (any) streak++; else if (w !== ws) break;
    if (streak > 520 || w < "2000-01-01") break;
  }
  const first = shiftDate(ws, -28);
  let cells = "";
  for (let i = 0; i < 35; i++) {
    const d = shiftDate(first, i), k = m.get(d), known = k && state.plan[k];
    const cls = `cal-cell${d === t ? " now" : ""}${d > t ? " future" : ""}`, num = dateOf(d).getDate();
    if (d > t) { cells += `<div class="${cls}">${num}</div>`; continue; }
    if (!k) { cells += `<button class="${cls}" data-date="${d}" aria-label="${esc(fmtDate(d))}: nothing logged">${num}</button>`; continue; }
    const count = Object.values(state.logs).filter(a => a.some(l => l.d === d)).length;
    const tip = `${fmtDate(d)}: ${known ? dayName(k) : "Trained"}, ${plural(count, "exercise")}`;
    cells += `<button class="${cls} on" style="--c:${known ? dayColor(k) : "var(--muted)"}" data-date="${d}" aria-label="${esc(tip)}">${num}</button>`;
  }
  const ready = planIds().filter(isReady);
  const ups = state.ups.filter(u => u.to > u.from && getEx(u.id)).slice(-8).reverse();
  const total = m.size;
  app.innerHTML = `
    <div class="exhead"><h1>Progress</h1></div>
    <div class="stats">
      <div class="stat"><b>${thisWeek}</b><span>${thisWeek === 1 ? "day" : "days"} trained this week</span></div>
      <div class="stat"><b>${streak}</b><span>${streak === 1 ? "week" : "weeks"} in a row</span></div>
      <div class="stat"><b>${total}</b><span>training ${total === 1 ? "day" : "days"} logged</span></div>
    </div>
    <section class="sect"><h2>Last five weeks</h2>
      <p>${total ? "Coloured days are days you trained. " : ""}Tap a day to see or add a workout.</p>
      <div class="cal">
        ${["M", "T", "W", "T", "F", "S", "S"].map(x => `<div class="cal-head">${x}</div>`).join("")}${cells}
      </div>
      <div class="legend">${state.days.map(d => `<span><i style="background:${dayColor(d.key)}"></i>${esc(withDay(d.label))}</span>`).join("")}</div>
    </section>
    <section class="sect"><h2>Ready to move up</h2>
      ${ready.length ? `<div class="related">${ready.map(id => `<button class="rel" data-go="${esc(id)}">${esc(getEx(id).name)} <small>· ${esc(getEx(id).steps[lvl(id) + 1][0])} next</small></button>`).join("")}</div>`
        : `<p>Nothing yet. An exercise shows up here after you hit its target in two sessions in a row.</p>`}
    </section>
    <section class="sect"><h2>Recent level-ups</h2>
      ${ups.length ? `<ul class="loglist">${ups.map(u => { const e = getEx(u.id); return `<li class="up"><span class="dt">${esc(fmtDate(u.d))}</span><span class="what">${esc(e.name)}<small>${esc(e.steps[u.from] ? e.steps[u.from][0] : "")} → ${esc(e.steps[u.to] ? e.steps[u.to][0] : "")}</small></span></li>`; }).join("")}</ul>`
        : `<p>When you move up a step, it's recorded here.</p>`}
    </section>`;
}

// ---------- a past day: see it, fix it, or log a workout that was missed ----------
let past = null;   // { date, day }
// The step the person was on at the end of a past date, worked back from the recorded level changes.
function stepOn(id, date) {
  let step = lvl(id);
  for (const u of state.ups.slice().reverse()) if (u.id === id && u.d > date) step = u.from;
  return baseEx(id).steps[step] ? step : lvl(id);
}
const loggedOn = (id, date) => (state.logs[id] || []).find(l => l.d === date) || null;
const pastInputs = id => [...document.querySelectorAll("#past input")].filter(i => i.dataset.bd === id);
function renderPast(date) {
  if (!past || past.date !== date) {
    const k = trainedDates().get(date);
    if (k && state.plan[k]) past = { date, day: k };
    else {
      // Nothing logged: guess the day that came next in the rotation at that point.
      const before = [...trainedDates()].filter(([d, x]) => d < date && state.plan[x]).sort().pop(), keys = dayKeys();
      past = { date, day: before ? keys[(keys.indexOf(before[1]) + 1) % keys.length] : keys[0] };
    }
  }
  if (!state.plan[past.day]) past.day = dayKeys()[0];
  paint(past.day);
  const list = dayList(past.day), extra = Object.keys(state.logs).filter(id => getEx(id) && !list.includes(id) && loggedOn(id, date));
  const row = id => {
    const e = getEx(id), log = loggedOn(id, date), step = log ? log.step : stepOn(id, date), s = e.steps[step] || e.steps[lvl(id)], tg = parseTarget(s[1]);
    const prev = (state.logs[id] || []).filter(l => l.d < date && l.step === step).pop();
    const n = Math.min(6, Math.max(tg ? tg.sets : 3, log ? log.sets.length : 0, prev ? prev.sets.length : 0));
    return `<li class="${log ? "has" : ""}" data-bdrow="${esc(id)}" data-step-at="${step}"><div class="bd-head"><b>${esc(e.name)}</b><span>${esc(s[0])}${s[1] ? ` · ${esc(s[1])}` : ""}</span></div>
      <div class="bd-sets" style="--cols:${Math.max(n, 3)}">${Array.from({ length: n }, (_, i) => `<input type="number" inputmode="numeric" enterkeyhint="next" min="0" max="9999" data-bd="${esc(id)}" aria-label="${esc(e.name)}, set ${i + 1}, ${tg && tg.unit === "s" ? "seconds" : "reps"}" value="${log && log.sets[i] != null ? log.sets[i] : ""}" placeholder="${prev && prev.sets[i] != null ? prev.sets[i] : ""}">`).join("")}</div>
      ${prev ? `<button class="linkbtn tap" data-bdsame="${esc(id)}" ${log ? "hidden" : ""}>Same as ${esc(fmtDate(prev.d))}</button>` : ""}</li>`;
  };
  const long = dateOf(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  app.innerHTML = `
    <button class="back" data-progress>← Progress</button>
    <div class="exhead"><h1>${esc(long)}</h1></div>
    <p class="lead">Type the reps or seconds for each set you did. Leave the rest empty. It's saved as you type.</p>
    <div class="daypick" role="group" aria-label="Which day did you train?">${state.days.map(d => `<button data-bdday="${d.key}" style="--c:${dayColor(d.key)}" aria-pressed="${d.key === past.day}">${esc(d.label)}</button>`).join("")}</div>
    <div id="past">
      ${list.length ? `<ul class="bdlist">${list.map(row).join("")}</ul>` : `<div class="tip">There are no exercises on ${esc(dayName(past.day))} yet.</div>`}
      ${extra.length ? `<section class="sect"><h2>Also logged that day</h2><ul class="bdlist">${extra.map(row).join("")}</ul></section>` : ""}
    </div>
    <p class="note">Grey numbers are from the session before. To remove an exercise from this day, clear its numbers.</p>
    <button class="btn primary big wide" data-progress>Done</button>`;
}
// Every keystroke goes straight into that day's log; an emptied exercise is taken off it.
function keepPast(id) {
  const row = document.querySelector(`[data-bdrow="${id}"]`), vals = pastInputs(id).filter(i => i.value.trim() !== "").map(i => cleanNum(i.value));
  if (vals.length) saveLog(id, vals, Number(row.dataset.stepAt), past.date);
  else {
    const left = (state.logs[id] || []).filter(l => !(l.d === past.date && l.step === Number(row.dataset.stepAt)));
    if (left.length) state.logs[id] = left; else delete state.logs[id];
    persist();
  }
  row.classList.toggle("has", vals.length > 0);
  const same = row.querySelector("[data-bdsame]"); if (same) same.hidden = vals.length > 0;
  past.changed = true;
}

// ---------- skills ----------
// A requirement [exercise, step, amount] is met by logging that amount in one set of the step
// (or a harder step on the same ladder), or by moving past a step whose target is at least that amount.
let skillPick = null, knownMet = null;
const skillById = id => SKILLS.find(k => k.id === id);
function reqUnit(ex, step) { return parseTarget(getEx(ex).steps[step][1]) || { unit: "reps", per: "" }; }
function reqText(ex, step, n) {
  const tg = reqUnit(ex, step), per = tg.per ? ` per ${tg.per}` : "";
  return tg.unit === "s" ? `${n}s hold${per}` : `${n}${per || (n === 1 ? " rep" : " reps")} in one set`;
}
// A step's name, with its exercise in front when the step name alone is unclear ("Sissy squats: Assisted, full range").
function stepLabel(ex, step) {
  const e = getEx(ex), nm = e.steps[step][0], head = norm(e.name.split(/\s+/)[0]);
  return norm(nm).includes(head) ? nm : `${e.name}: ${nm}`;
}
function reqShort(ex, step, n) { return reqUnit(ex, step).unit === "s" ? `${n}s` : `× ${n}`; }
function tracked(id) { return daysOf(id).length > 0 || Number.isInteger(state.levels[id]) || !!(state.logs[id] && state.logs[id].length); }
function reqStatus([ex, step, n]) {
  const e = getEx(ex);
  if (!e || !e.steps[step]) return { met: false, p: 0, note: "" };
  const unit = reqUnit(ex, step).unit, u = unit === "s" ? "s" : "";
  const same = i => { const t = e.steps[i] && parseTarget(e.steps[i][1]); return t && t.unit === unit ? t : null; };
  let best = 0;
  for (const l of state.logs[ex] || []) if (l.step >= step && same(l.step)) best = Math.max(best, ...l.sets);
  const c = lvl(ex);
  let passed = false;
  for (let i = step; i < c; i++) { const t = same(i); if (t && t.goal >= n) passed = true; }
  if (best >= n) return { met: true, p: 1, note: `Done. Your best is ${best}${u}.` };
  if (passed) return { met: true, p: 1, note: "Done. You've moved past this step." };
  if (best > 0) return { met: false, p: Math.min(0.95, best / n), best, note: `Best so far: ${best}${u} of ${n}${u}.` };
  if (!tracked(ex)) return { met: false, p: 0, note: `${e.name} isn't in your plan. Add it to a day to track this.` };
  if (c < step) return { met: false, p: 0.5 * (c + 1) / (step + 1), note: `You're on ${e.steps[c][0]}, ${plural(step - c, "step")} before this one.` };
  return { met: false, p: 0.5, note: c === step ? `Log a session of ${e.steps[step][0]} to check this.` : `Log a set of ${e.steps[step][0]} or harder to check this.` };
}
// open: every requirement met and not started yet · close: most of the way · training: already in the plan
function skillState(sk) {
  const rs = sk.req.map(reqStatus), met = rs.every(r => r.met);
  const inPlan = daysOf(sk.ex).length > 0;
  const training = inPlan && (!!CATALOG[sk.ex] || lvl(sk.ex) >= sk.at);
  const p = rs.reduce((a, r) => a + r.p, 0) / rs.length;
  return { rs, met, inPlan, training, p, kind: training ? "training" : met ? "open" : p >= 0.6 ? "close" : "locked" };
}
const openSkills = () => SKILLS.filter(sk => skillState(sk).kind === "open").map(sk => sk.id);
function updateSkillsBadge() {
  const b = document.getElementById("nav-skills");
  if (!b) return;
  const n = state.setup ? openSkills().filter(id => !state.skillsSeen.includes(id)).length : 0;
  b.querySelector(".lb").innerHTML = `Skills${n ? `<span class="badge">${n}<span class="vh"> newly unlocked</span></span>` : ""}`;
}
// After a change: names any skill that just became unlocked, for the toast.
function unlockNote() {
  const now = SKILLS.filter(sk => skillState(sk).met).map(sk => sk.id);
  const fresh = knownMet ? now.filter(id => !knownMet.includes(id)) : [];
  knownMet = now;
  updateSkillsBadge();
  const names = fresh.map(skillById).filter(sk => !skillState(sk).training).map(sk => sk.name);
  return names.length ? `New skill unlocked: ${names.join(", ")}. Open Skills to start it.` : "";
}
const withNote = (msg, note) => [msg, note].filter(Boolean).join(". ").replace(/\.\. /g, ". ");

function unlocksHTML(id) {
  const list = SKILLS.filter(sk => sk.req.some(r => r[0] === id));
  if (!list.length) return "";
  return `<section class="sect"><h2>Unlocks</h2><p>Skills this exercise counts toward. Tap one to see everything it needs.</p>
    <div class="related">${list.map(sk => {
      const st = skillState(sk);
      const mine = sk.req.map((r, i) => [r, st.rs[i]]).filter(([r]) => r[0] === id)
        .map(([r, rs]) => `${rs.met ? "✓ " : ""}${esc(getEx(id).steps[r[1]][0])} ${esc(reqShort(...r))}`).join(", ");
      return `<button class="rel" data-skillgo="${sk.id}">${esc(sk.name)}${st.met ? " ✓" : ""} <small>· needs ${mine}</small></button>`;
    }).join("")}</div></section>`;
}

function skillCardHTML(sk, st) {
  const e = getEx(sk.ex), demo = demoHTML(sk.ex, sk.show, "skill-demo");
  const inLadder = !CATALOG[sk.ex];
  const reqs = sk.req.map((r, i) => {
    const s = st.rs[i], re = getEx(r[0]);
    return `<li class="${s.met ? "met" : ""}"><span class="mk" aria-hidden="true">${s.met ? "✓" : ""}</span>
      <span class="rq"><span class="vh">${s.met ? "Done: " : "Not yet: "}</span><b>${esc(stepLabel(r[0], r[1]))}</b> · ${esc(reqText(...r))}
        <small>${esc(s.note)}</small>
        ${!s.met && s.best ? `<span class="rbar" aria-hidden="true"><i style="width:${Math.round(s.p * 100)}%"></i></span>` : ""}</span></li>`;
  }).join("");
  let act = "";
  if (st.training) {
    act = `<div class="btns"><button class="btn ghost small" data-go="${esc(sk.ex)}">Open ${esc(e.name)}</button>
      <span class="note">On ${esc(withDay(daysOf(sk.ex).map(dayLabel).join(" and ")))}, level ${lvl(sk.ex) + 1} of ${e.steps.length}</span></div>`;
  } else if (st.met && st.inPlan) {
    act = `<div class="btns"><button class="btn good" data-skillstart="${sk.id}">Start ${esc(e.steps[sk.at][0])}</button></div>`;
  } else if (st.met || skillPick === sk.id) {
    act = `<div class="sk-add"><span>${st.met ? "Start it on" : "Add it to"}</span>${state.days.map(d =>
      `<button class="btn small ghost" style="--day:${dayColor(d.key)}" data-skilladd="${sk.id}" data-d="${d.key}">${esc(d.label)}</button>`).join("")}</div>`;
  } else if (!inLadder) {
    act = `<button class="linkbtn tap" data-skillpick="${sk.id}">Add it anyway</button>`;
  }
  const where = inLadder ? `Step ${sk.at + 1} of your ${e.name} progression.` : `Starts with ${e.steps[sk.at][0]}.`;
  const tag = st.kind === "open" ? `<span class="tag good">Unlocked</span>` : st.kind === "training" ? `<span class="tag">Training</span>`
    : `<span class="tag">${st.rs.filter(r => r.met).length} of ${st.rs.length} done</span>`;
  return `<article class="skill ${st.kind}" id="sk-${sk.id}">
    <div class="sk-top${demo ? "" : " nodemo"}">${demo}
      <div class="sk-info">${tag}
        <p>${esc(sk.about)} ${esc(where)}</p></div></div>
    <ul class="reqs" aria-label="What ${esc(sk.name)} needs">${reqs}</ul>
    ${act}</article>`;
}

// One tile per skill: a still of the skill, its name, and one bar per requirement.
function skillTileHTML(sk, st, isNew) {
  const met = st.rs.filter(r => r.met).length;
  const status = st.kind === "training" ? `Level ${lvl(sk.ex) + 1} of ${getEx(sk.ex).steps.length}` : st.met ? "Unlocked" : `${met} of ${st.rs.length} done`;
  return `<button class="tile ${st.kind}" data-skillgo="${sk.id}">
    ${isNew ? `<span class="new">New</span>` : ""}${demoHTML(sk.ex, sk.show, "tile-demo still")}
    <span class="tile-name">${esc(sk.name)}</span>
    <span class="tile-bars" aria-hidden="true">${st.rs.map(r => `<i class="${r.met ? "met" : ""}"><b style="width:${Math.round((r.met ? 1 : r.best ? r.p : 0) * 100)}%"></b></i>`).join("")}</span>
    <span class="tile-st">${status}</span></button>`;
}
function renderSkills() {
  setDay(currentDay);
  const all = SKILLS.map(sk => ({ sk, st: skillState(sk) }));
  const groups = [["open", "Unlocked"], ["training", "You're training"], ["close", "Getting close"], ["locked", "Still locked"]];
  const seen = state.skillsSeen.slice(), any = all.some(x => x.st.kind !== "locked");
  app.innerHTML = `
    <div class="exhead"><h1>Skills</h1></div>
    <p class="lead">${any ? "Tap a skill to see what it needs and how close you are." : "Nothing is unlocked yet, which is normal at the start. This is your roadmap: tap a skill to see what to build first."}</p>
    ${groups.map(([k, title]) => {
      const list = all.filter(x => x.st.kind === k).sort((a, b) => b.st.p - a.st.p);
      return list.length ? `<section class="sect"><h2>${title}</h2><div class="tiles">${list.map(x => skillTileHTML(x.sk, x.st, k === "open" && !seen.includes(x.sk.id))).join("")}</div></section>` : "";
    }).join("")}`;
  mountDemos(app);
  const open = all.filter(x => x.st.kind === "open").map(x => x.sk.id);
  if (open.some(id => !seen.includes(id))) { state.skillsSeen = uniq(seen.concat(open)); persist(); }
}
function renderSkill(id) {
  setDay(currentDay);
  const sk = skillById(id);
  app.innerHTML = `
    <button class="back" data-skills>← Skills</button>
    <div class="exhead"><p class="eyebrow">${esc(sk.group)} · ${esc(sk.kit)}</p><h1>${esc(sk.name)}</h1></div>
    ${skillCardHTML(sk, skillState(sk))}
    <p class="note">A requirement counts when you log that amount in one set, on that step or a harder one. The amounts are guidelines, so trust how your joints feel too.</p>`;
  mountDemos(app);
}

// ---------- level-up moment ----------
let celeReturn = null;
function closeCelebration() {
  const el = document.getElementById("cele");
  if (!el) return;
  el.remove();
  document.body.classList.remove("has-cele");
  if (celeReturn && document.contains(celeReturn)) celeReturn.focus();
  celeReturn = null;
}
// Shown when the person moves up a step they earned (not when they set a level by hand).
function celebrate(id, from, sessions, note) {
  closeCelebration();
  const e = getEx(id), to = lvl(id), s = e.steps[to], plain = explainTarget(s[1]);
  const el = document.createElement("div");
  el.id = "cele"; el.className = "cele";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-labelledby", "cele-h");
  el.innerHTML = `<div class="cele-in">
    <p class="cele-k">Level up</p>
    <div class="cele-mid"><div class="cele-rungs" aria-hidden="true">${e.steps.map((_, i) => `<i class="${i < to ? "on" : i === to ? "on top" : ""}" style="--i:${i}"></i>`).join("")}</div>${demoHTML(id, to, "cele-demo")}</div>
    <h2 id="cele-h">${esc(s[0])}</h2>
    <p>Level ${to + 1} of ${e.steps.length} on ${esc(e.name)}.${sessions > 1 ? ` You earned it with ${sessions} sessions of ${esc(e.steps[from][0])}.` : ""}</p>
    ${plain ? `<p class="cele-new"><b>New target</b>${esc(plain)}</p>` : ""}
    ${note ? `<p class="cele-new"><b>And there's more</b>${esc(note)}</p>` : ""}
    <button class="btn big good" data-celeclose>Let's go</button></div>`;
  celeReturn = document.activeElement;
  document.body.append(el);
  document.body.classList.add("has-cele");
  mountDemos(el);
  el.querySelector("[data-celeclose]").focus();
  el.addEventListener("click", ev => { if (ev.target === el || ev.target.closest("[data-celeclose]")) closeCelebration(); });
  el.addEventListener("keydown", ev => { if (ev.key === "Escape") closeCelebration(); if (ev.key === "Tab") ev.preventDefault(); });
  if (navigator.vibrate) navigator.vibrate([60, 60, 60, 60, 180]);
}
function levelUp(id, n) {
  const from = lvl(id), sessions = stepLogs(id, from).length;
  setLevel(id, n);
  const note = unlockNote();
  rerender();
  celebrate(id, from, sessions, note);
}

// ---------- add exercise ----------
let add = null;

function renderAdd() {
  setDay(currentDay);
  add = { fromLib: false, query: "", days: new Set([currentDay]), phase: "idle", match: null, result: null, resultId: null, resultStart: 0, active: -1, opts: [], manualText: "", msg: "" };
  app.innerHTML = `
    <button class="back" data-back>← ${esc(dayName(currentDay))}</button>
    <div class="exhead"><h1>Add an exercise</h1></div>
    <div class="field">
      <label for="q">Search, or browse the library below</label>
      <div class="combo">
        <input id="q" type="text" autocomplete="off" autocapitalize="sentences" spellcheck="false" placeholder="Start typing, e.g. front lever"
          role="combobox" aria-expanded="false" aria-controls="sugg" aria-autocomplete="list" enterkeyhint="search">
        <ul class="sugg" id="sugg" role="listbox" hidden></ul>
      </div>
    </div>
    <fieldset>
      <legend>Add to</legend>
      <div class="daypick">${state.days.map(d => `<label style="--c:${dayColor(d.key)}"><input type="checkbox" id="day-${d.key}" value="${d.key}" ${d.key === currentDay ? "checked" : ""}><span>${esc(d.label)}</span></label>`).join("")}</div>
    </fieldset>
    <div id="addbody" style="display:grid;gap:14px"></div>`;
  const q = document.getElementById("q");
  q.addEventListener("input", () => {
    add.query = q.value; add.match = null; add.result = null; add.msg = "";
    if (add.phase !== "manual") add.phase = "idle";
    updateSuggestions(); renderAddBody();
  });
  q.addEventListener("focus", updateSuggestions);
  q.addEventListener("blur", () => setTimeout(hideSuggestions, 150));
  q.addEventListener("keydown", onComboKey);
  document.querySelectorAll(".daypick input").forEach(cb => cb.addEventListener("change", () => {
    cb.checked ? add.days.add(cb.value) : add.days.delete(cb.value);
    renderAddBody();
  }));
  renderAddBody();
}

function optLabel(o) {
  const e = getEx(o.id), inPlan = daysOf(o.id).length > 0;
  const isSelf = o.step < 0 || norm(e.steps[o.step][0]) === norm(e.name);
  if (inPlan) return isSelf && norm(o.name) === norm(e.name) ? "In your plan" : `Step ${o.step < 0 ? lvl(o.id) + 1 : o.step + 1} of ${e.name}`;
  return isSelf && norm(o.name) === norm(e.name) ? "Ladder" : `Step ${o.step < 0 ? e.start + 1 : o.step + 1} of ${e.name}`;
}

function suggestionsFor(query) {
  const n = norm(query);
  if (!n) return [];
  const words = query.toLowerCase().split(/[\s-]+/).filter(Boolean);
  const scored = [];
  for (const o of buildIndex().values()) {
    const nn = norm(o.name), lw = o.name.toLowerCase();
    let score = -1;
    if (nn.startsWith(n)) score = 0;
    else if (words.every(w => lw.split(/[\s,()-]+/).some(t => t.startsWith(w)))) score = 1;
    else if (nn.includes(n)) score = 2;
    if (score < 0) continue;
    if (o.step < 0) score -= 0.5;
    scored.push({ ...o, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.name.length - b.name.length).slice(0, 7);
}

function highlight(name, query) {
  const i = name.toLowerCase().indexOf(query.toLowerCase().trim());
  if (!query.trim() || i < 0) return esc(name);
  const j = i + query.trim().length;
  return esc(name.slice(0, i)) + "<mark>" + esc(name.slice(i, j)) + "</mark>" + esc(name.slice(j));
}

function updateSuggestions() {
  const list = document.getElementById("sugg"), q = document.getElementById("q");
  if (!list || !add) return;
  add.opts = suggestionsFor(add.query);
  if (add.query.trim() && !add.opts.some(o => norm(o.name) === norm(add.query))) add.opts.push({ name: add.query.trim(), find: true });
  add.active = -1;
  if (!add.opts.length || add.match) { hideSuggestions(); return; }
  list.innerHTML = add.opts.map((o, i) => `<li class="opt" role="option" id="opt-${i}" data-opt="${i}" aria-selected="false">
    <span>${o.find ? `Write my own steps for “${esc(o.name)}”` : highlight(o.name, add.query)}</span><small>${o.find ? "New" : esc(optLabel(o))}</small></li>`).join("");
  list.hidden = false;
  q.setAttribute("aria-expanded", "true");
}
function hideSuggestions() {
  const list = document.getElementById("sugg"), q = document.getElementById("q");
  if (list) list.hidden = true;
  if (q) { q.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); }
}
function setActive(i) {
  add.active = i;
  document.querySelectorAll(".opt").forEach((el, k) => el.setAttribute("aria-selected", String(k === i)));
  const q = document.getElementById("q");
  if (i >= 0) q.setAttribute("aria-activedescendant", "opt-" + i); else q.removeAttribute("aria-activedescendant");
}

function chooseMatch(o) {
  const q = document.getElementById("q");
  if (q) q.value = add.query = o.name;
  hideSuggestions();
  add.match = o; add.msg = "";
  if (daysOf(o.id).length) { add.phase = "existing"; }
  else {
    const e = getEx(o.id);
    add.phase = "result"; add.result = e; add.resultId = o.id;
    add.resultStart = o.step >= 0 ? o.step : e.start;
  }
  renderAddBody();
}
function pickOption(i) {
  const o = add.opts[i]; if (!o) return;
  if (o.find) { hideSuggestions(); add.phase = "manual"; add.msg = ""; renderAddBody(); return; }
  chooseMatch(o);
}
function findLadder() {
  const name = add.query.trim();
  if (!name) return;
  const hit = buildIndex().get(norm(name));
  if (hit) { chooseMatch(hit); return; }
  hideSuggestions();
  add.phase = "manual";
  add.msg = `There's no ready-made progression for “${name}”. Write the steps below, easiest first.`;
  renderAddBody();
}
function onComboKey(ev) {
  const list = document.getElementById("sugg");
  const open = list && !list.hidden && add.opts.length;
  if (ev.key === "ArrowDown" && open) { ev.preventDefault(); setActive((add.active + 1) % add.opts.length); }
  else if (ev.key === "ArrowUp" && open) { ev.preventDefault(); setActive((add.active - 1 + add.opts.length) % add.opts.length); }
  else if (ev.key === "Escape") hideSuggestions();
  else if (ev.key === "Enter") {
    ev.preventDefault();
    if (open && add.active >= 0) pickOption(add.active); else findLadder();
  }
}

const joinDays = ds => ds.map(dayLabel).join(" and ");

function renderAddBody() {
  const box = document.getElementById("addbody"); if (!box) return;
  const name = add.query.trim();
  const noDays = !add.days.size;
  const chosen = esc(withDay(joinDays(dayKeys().filter(d => add.days.has(d)))));
  let html = "";
  if (add.phase === "existing" && add.match) {
    const m = add.match, e = getEx(m.id), inDays = daysOf(m.id);
    const newDays = dayKeys().filter(d => add.days.has(d) && !inDays.includes(d));
    const isStep = m.step >= 0 && norm(e.steps[m.step][0]) !== norm(e.name);
    const where = esc(withDay(joinDays(inDays)));
    html = `${add.fromLib ? `<button class="linkbtn tap" data-libback>← Back to the library</button>` : ""}<p class="note">${isStep
        ? `<b>${esc(e.steps[m.step][0])}</b> is step ${m.step + 1} of your <b>${esc(e.name)}</b> ladder (${where}).`
        : `<b>${esc(e.name)}</b> is already in your plan on ${where}.`}</p>
      <div class="btns">
        ${isStep && m.step !== lvl(m.id) ? `<button class="btn primary" data-jumpto="${m.step}">Make it my ${esc(e.name)} level</button>` : ""}
        ${newDays.length ? `<button class="btn ${isStep && m.step !== lvl(m.id) ? "ghost" : "primary"}" data-addexisting>Also add to ${esc(withDay(joinDays(newDays)))}</button>` : ""}
        <button class="btn ghost" data-go="${esc(m.id)}">Open ${esc(e.name)}</button></div>`;
  } else if (add.phase === "result" && add.result) {
    const r = add.result;
    const need = needNote(add.resultId, state.kit);
    html = `${add.fromLib ? `<button class="linkbtn tap" data-libback>← Back to the library</button>` : ""}<div class="card">
        <div>${r.focus ? `<p class="eyebrow">${esc(r.focus)}</p>` : ""}<h2>${esc(r.name)}</h2>${need ? `<p class="note">${esc(need)}.</p>` : ""}</div>
        ${demoHTML(add.resultId, add.resultStart, "card-demo")}
        ${ladderHTML(r, add.resultStart, false)}
        ${relatedHTML(r, null, false) ? `<div><p class="eyebrow" style="margin-bottom:8px">Related</p>${relatedHTML(r, null, false)}</div>` : ""}
        <div class="field"><label for="startlvl">Your level</label>
          <select id="startlvl">${r.steps.map((s, i) => `<option value="${i}" ${i === add.resultStart ? "selected" : ""}>${i + 1}. ${esc(s[0])}</option>`).join("")}</select></div>
      </div>
      <div class="btns"><button class="btn primary" data-save ${noDays ? "disabled" : ""}>${noDays ? "Choose a day" : `Add to ${chosen}`}</button></div>`;
  } else if (add.phase === "manual") {
    html = `${add.msg ? `<p class="note">${esc(add.msg)}</p>` : ""}
      <div class="field"><label for="manual">Steps, easiest first. One per line, with an optional target after a dash.</label>
        <textarea id="manual" rows="6" placeholder="Knee push-up - 3 × 12&#10;Push-up - 3 × 10&#10;Archer push-up - 3 × 6 per side">${esc(add.manualText)}</textarea></div>
      <div class="btns"><button class="btn primary" data-savemanual ${noDays || !name ? "disabled" : ""}>${!name ? "Type a name first" : noDays ? "Choose a day" : `Add to ${chosen}`}</button></div>
      <p class="note">Add a target to each step, like "3 × 10" or "3 × 30s", so Calgoal can tell you when to move up.</p>`;
  } else if (!name) {
    html = libraryHTML();
  } else {
    html = `<div class="btns"><button class="btn primary" data-find ${!name ? "disabled" : ""}>Find progression</button>
      <button class="linkbtn tap" data-manual>Write the steps myself</button></div>
      <p class="note">Pick a suggestion as you type. Calgoal has ready-made progressions for ${Object.keys(CATALOG).length + Object.keys(EX).length} exercises, and you can search for any step inside them.</p>`;
  }
  box.innerHTML = html;
  mountDemos(box);
  const ta = document.getElementById("manual");
  if (ta) ta.addEventListener("input", () => { add.manualText = ta.value; });
}

// Every exercise, grouped by body part.
function libraryHTML() {
  const own = Object.keys(state.custom);
  const groups = GROUPS.concat(own.length ? [{ key: "own", label: "Your own", ids: own }] : []);
  return `<div class="lib">
    ${groups.map(g => {
      const ids = g.ids.filter(id => getEx(id));
      return `<details class="lib-group"${add.libOpen === g.key ? " open" : ""} data-group="${g.key}"><summary><span>${esc(g.label)}</span><small>${ids.length}</small></summary>
        <ul>${ids.map(id => {
          const e = getEx(id), where = daysOf(id), note = needNote(id, state.kit);
          return `<li><button class="lib-item" data-lib="${esc(id)}"><span>${esc(e.name)}</span>
            <small>${where.length ? `<b>On ${esc(where.map(dayLabel).join(", "))}</b>` : note ? esc(note) : esc(e.focus || "")}</small></button></li>`;
        }).join("")}</ul></details>`;
    }).join("")}
    <button class="linkbtn tap" data-manual>Or write the steps of your own exercise</button>
  </div>`;
}

function addToDays(id, start) {
  for (const d of add.days) if (state.plan[d] && !dayList(d).includes(id)) state.plan[d].push(id);
  state.levels[id] = start;
  persist();
  currentDay = dayKeys().find(d => add.days.has(d)) || currentDay;
  openStep = null;
  location.hash = "ex-" + id;
}
function newId(name) { return "c-" + (norm(name).slice(0, 30) || "exercise") + "-" + Math.random().toString(36).slice(2, 6); }
function parseManual(text) {
  return text.split("\n").map(l => l.trim()).filter(Boolean).slice(0, 10).map(l => {
    const m = l.split(/\s+[-–—|]\s+/);
    return [str(m[0], 70), str(m.slice(1).join(" - "), 40), ""];
  }).filter(s => s[0]);
}

// ---------- add a training day ----------
let nd = null;
function renderNewDay() {
  if (state.days.length >= MAX_DAYS) { location.replace("#" + currentDay); return; }
  setDay(currentDay);
  let n = 4; while (state.plan["d" + n]) n++;
  paint("d" + n);
  if (!nd) nd = { tpl: null, name: "", touched: false, order: [], on: new Set() };
  const kit = state.kit;
  const count = t => t.ids.length ? plural(pickFrom(t.ids, kit, 5).on.size, "exercise") : "Fill it yourself";
  app.innerHTML = `
    <button class="back" data-back>← ${esc(dayName(currentDay))}</button>
    <div class="exhead"><h1>Add a training day</h1></div>
    <p class="lead">Pick a starting point. You can change the exercises before you save, and any time after.</p>
    <div class="tplgrid">${TEMPLATES.map(t => `<button class="choice" data-tpl="${t.key}" aria-pressed="${nd.tpl === t.key}"><b>${esc(t.label)}</b><span>${count(t)}</span></button>`).join("")}</div>
    ${nd.tpl ? `<div class="nd-form" id="nd-form">
      <div class="field"><label for="nd-name">Name of the day</label><input id="nd-name" class="textin" type="text" maxlength="16" value="${esc(nd.name)}" autocomplete="off"></div>
      ${nd.order.length ? `<fieldset><legend>Exercises</legend>
        <ul class="pick">${nd.order.map(id => {
          const e = getEx(id), note = needNote(id, kit), where = daysOf(id), on = nd.on.has(id);
          return `<li class="${on ? "" : "off"}"><label class="pick-head" for="nd-${esc(id)}"><input type="checkbox" id="nd-${esc(id)}" data-ndpick="${esc(id)}" ${on ? "checked" : ""}>
            <span>${esc(e.name)}<em class="pick-sub">Starts at ${esc(e.steps[startLevel(id)][0])}</em></span>${note ? `<small>${esc(note)}</small>` : where.length ? `<small>also on ${esc(where.map(dayLabel).join(", "))}</small>` : ""}</label></li>`;
        }).join("")}</ul></fieldset>`
        : `<p class="note">The day starts empty. Open it and tap Add an exercise to fill it.</p>`}
      <div class="btns"><button class="btn primary" data-ndsave id="nd-save">Add ${esc(withDay(nd.name.trim() || "this"))}</button></div>
    </div>` : ""}`;
}

// ---------- backup and data ----------
let pendingRestore = null;
function backupText() { return JSON.stringify({ app: "rung-by-rung", version: 2, exported: today(), state }); }
function markBackedUp() { state.backupAt = today(); state.snooze = ""; persist(); }

function renderBackup() {
  setDay(currentDay);
  pendingRestore = null;
  app.innerHTML = `
    <button class="back" data-back>← ${state.setup ? esc(dayName(currentDay)) : "Back"}</button>
    <div class="exhead"><h1>Backup and data</h1></div>
    ${state.setup ? `<section class="sect">
      <h2>Save a backup</h2>
      <p>Your plan, levels and log are stored on this phone only. ${state.backupAt ? `Your last backup was ${fmtAgo(state.backupAt)}.` : "You haven't made a backup yet."} Save one now and then, and always before uninstalling the app or clearing its data.</p>
      <div class="btns">${CAN_DOWNLOAD ? `<button class="btn primary" data-dl>Save backup file</button>` : ""}<button class="btn ${CAN_DOWNLOAD ? "ghost" : "primary"}" data-copy>Copy backup text</button></div>
    </section>` : ""}
    <section class="sect">
      <h2>Restore</h2>
      <p>Paste backup text, or choose a backup file. This replaces what's on this phone now.</p>
      <div style="display:grid;gap:10px">
        <textarea id="bk-in" class="mono" rows="4" placeholder="Paste backup text here"></textarea>
        <div class="btns"><label class="btn ghost filebtn" for="bk-file">Choose file</label><input type="file" id="bk-file" accept=".json,application/json,text/plain" hidden>
          <button class="btn primary" data-restore>Restore</button></div>
        <div id="bk-msg"></div>
      </div>
    </section>
    ${state.setup ? `<section class="sect">
      <h2>Reset levels</h2>
      <p>Puts every exercise back on its starting step. Your plan and log stay as they are.</p>
      <div id="reset-box"><button class="btn ghost" data-resetask>Reset all levels</button></div>
    </section>` : ""}`;
  document.getElementById("bk-file").addEventListener("change", ev => {
    const f = ev.target.files && ev.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => { document.getElementById("bk-in").value = String(r.result || ""); checkRestore(); };
    r.readAsText(f);
  });
}

function checkRestore() {
  const msg = document.getElementById("bk-msg");
  const text = document.getElementById("bk-in").value.trim();
  pendingRestore = null;
  if (!text) { msg.innerHTML = `<p class="err">Paste your backup text or choose a backup file first.</p>`; return; }
  let raw;
  try { raw = JSON.parse(text); } catch (e) { msg.innerHTML = `<p class="err">That isn't a Calgoal backup. Copy the whole backup text and try again.</p>`; return; }
  const inner = raw && raw.app === "rung-by-rung" && raw.state ? raw.state : raw;
  if (!inner || typeof inner !== "object" || !["levels", "logs", "plan", "adds", "custom"].some(k => inner[k] && typeof inner[k] === "object")) {
    msg.innerHTML = `<p class="err">That isn't a Calgoal backup. Copy the whole backup text and try again.</p>`; return;
  }
  const s = normalizeState(raw);
  const nEx = uniq(s.days.flatMap(d => s.plan[d.key])).length;
  const nLogs = Object.values(s.logs).reduce((a, l) => a + l.length, 0);
  pendingRestore = s;
  msg.innerHTML = `<div class="confirm"><span>Found a plan with ${plural(s.days.length, "day")} and ${plural(nEx, "exercise")}, and ${plural(nLogs, "logged session")}. Replace what's on this phone?</span>
    <div class="btns"><button class="btn primary" data-confirmrestore>Replace</button><button class="btn ghost" data-cancelrestore>Cancel</button></div></div>`;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
  ta.remove();
  return ok;
}

// ---------- first-time setup and "Change my plan" ----------
let wiz = null;

function startWizard(edit) {
  wiz = { edit, exp: edit ? state.exp || null : null, kit: state.kit || "", days: state.days.map(d => ({ key: d.key, label: d.label })), plan: {}, levels: {}, returnDay: edit ? currentDay : dayKeys()[0] };
  for (const { key } of wiz.days) {
    const cur = dayList(key);
    // When editing, standard exercises that were removed are listed again (unticked) so they can come back.
    wiz.plan[key] = { order: [...cur, ...(DAYS[key] ? DAYS[key].list.filter(id => !cur.includes(id)) : [])], on: new Set(cur) };
    for (const id of wiz.plan[key].order) wiz.levels[id] = lvl(id);
  }
}
function wizSteps() { return (wiz.edit ? [] : ["setup", "setup-level", "setup-kit"]).concat(["setup-days"], wiz.days.map((_, i) => "setup-d-" + i)); }
function applyExperience(exp) {
  wiz.exp = exp;
  for (const id of Object.keys(wiz.levels)) wiz.levels[id] = levelFor(id, exp);
}
// First-run plan from the two answers: a short plan for someone new, the full one otherwise,
// leaving out what the equipment can't support and topping each day up to at least four exercises.
function buildFirstPlan() {
  const kit = wiz.kit, exp = wiz.exp || "some";
  for (const { key } of wiz.days) {
    if (!DAYS[key]) continue;
    const base = exp === "new" ? STARTER[key] : DAYS[key].list;
    const on = new Set(base.filter(id => fits(id, kit)));
    for (const id of FILL[key]) { if (on.size >= 4) break; if (fits(id, kit)) on.add(id); }
    wiz.plan[key] = { order: uniq([...base, ...FILL[key]].filter(id => on.has(id)).concat(base, DAYS[key].list)), on };
  }
  for (const id of uniq(Object.values(wiz.plan).flatMap(p => p.order))) wiz.levels[id] = levelFor(id, exp);
}
function fillFromTemplate(di, tplKey) {
  const day = wiz.days[di], t = TEMPLATES.find(x => x.key === tplKey);
  if (!day || !t) return;
  wiz.plan[day.key] = pickFrom(t.ids, wiz.kit, 5);
  for (const id of t.ids) if (wiz.levels[id] == null) wiz.levels[id] = Number.isInteger(state.levels[id]) ? lvl(id) : levelFor(id, wiz.exp || state.exp || "some");
  if (/^Day \d+$/.test(day.label.trim()) && t.day) day.label = t.day;
}
function finishWizard() {
  const next = {};
  for (const { key } of wiz.days) next[key] = wiz.plan[key].order.filter(id => wiz.plan[key].on.has(id));
  if (!wiz.days.some(d => next[d.key].length)) { toast("Pick at least one exercise to train."); return; }
  const edit = wiz.edit;
  state.days = wiz.days.map((d, i) => ({ key: d.key, label: str(d.label, 16) || "Day " + (i + 1) }));
  state.plan = next;
  if (wiz.kit) state.kit = wiz.kit;
  if (wiz.exp) state.exp = wiz.exp;
  for (const id of uniq(Object.values(next).flat())) state.levels[id] = wiz.levels[id];
  for (const id of Object.keys(state.custom)) if (!daysOf(id).length) { delete state.custom[id]; delete state.levels[id]; delete state.logs[id]; delete state.names[id]; delete state.targets[id]; }
  state.setup = true;
  persist();
  currentDay = next[wiz.returnDay] && next[wiz.returnDay].length ? wiz.returnDay : state.days.find(d => next[d.key].length).key;
  wiz = null;
  unlockNote();
  renderTabs();
  location.hash = currentDay;
  toast(edit ? "Plan updated" : "You're set. Tap Start workout to begin.");
}

function renderSetup(h) {
  if (wiz && !wiz.edit && state.setup) wiz = null;   // setup was finished or a backup restored meanwhile
  if (!wiz) startWizard(state.setup);
  const steps = wizSteps();
  if (!steps.includes(h) && !(wiz.edit && h === "setup-kit")) { location.replace("#" + steps[0]); return; }
  const stepNo = steps.indexOf(h) + (wiz.edit ? 1 : 0), stepCount = steps.length - (wiz.edit ? 0 : 1);
  const eyebrow = wiz.edit ? `Change my plan · ${stepNo} of ${stepCount}` : `Step ${stepNo} of ${stepCount}`;
  const nextStep = steps[steps.indexOf(h) + 1];

  if (h === "setup") {
    paint("pull");
    app.innerHTML = `<div class="setup">
      <div class="demo hero-demo" data-anim="pull-up" data-label="Pull-up"></div>
      <div class="exhead"><h1>Train one step at a time</h1></div>
      <p class="lead">Calgoal gives every bodyweight exercise a ladder of steps, from the easiest version to the hardest.</p>
      <ul class="points">
        <li>See how each step is done, with an animation and a video link.</li>
        <li>Log your sets and Calgoal tells you when to move up.</li>
        <li>It works offline, and everything stays on this phone.</li>
        <li>New to training? It sets you up with a short plan for about 3 days a week.</li>
      </ul>
      <div class="btns"><button class="btn primary big" data-wiz="setup-level">Set up my plan</button></div>
      <button class="linkbtn tap" data-backup style="justify-self:start">I have a backup to restore</button>
    </div>`;
    mountDemos(app);
    return;
  }

  if (h === "setup-level") {
    paint("pull");
    const opt = (key, title, text) => `<button class="choice" data-exp="${key}" aria-pressed="${wiz.exp === key}"><b>${title}</b><span>${text}</span></button>`;
    app.innerHTML = `<div class="setup">
      <p class="eyebrow">${eyebrow}</p>
      <div class="exhead"><h1>How much have you trained?</h1></div>
      <p class="lead">This sets your plan and a starting level for every exercise. You can change anything later.</p>
      <div class="choices">
        ${opt("new", "I'm new to this", "I can't do a full pull-up or 10 push-ups in a row yet.")}
        ${opt("some", "I've trained a bit", "I can do around 5 pull-ups and 10 or more push-ups.")}
        ${opt("lots", "I'm experienced", "I can do 10 or more pull-ups and I'm working on harder variations.")}
      </div>
      <div class="wiz-nav"><button class="btn ghost" data-wizback>Back</button></div>
    </div>`;
    return;
  }

  if (h === "setup-kit") {
    paint("pull");
    const opt = k => `<button class="choice" data-kit="${k}" aria-pressed="${wiz.kit === k}"><b>${KITS[k].label}</b><span>${KITS[k].text}</span></button>`;
    app.innerHTML = `<div class="setup">
      <p class="eyebrow">${wiz.edit ? "Change my plan" : eyebrow}</p>
      <div class="exhead"><h1>What can you train with?</h1></div>
      <p class="lead">Calgoal leaves out exercises that need equipment you don't have. You can still add them yourself.</p>
      <div class="choices">${Object.keys(KITS).map(opt).join("")}</div>
      <div class="wiz-nav">${wiz.edit ? `<button class="btn ghost" data-wiz="setup-days">Back</button>` : `<button class="btn ghost" data-wizback>Back</button>`}</div>
    </div>`;
    return;
  }

  if (h === "setup-days") {
    paint(wiz.days[0].key);
    app.innerHTML = `<div class="setup">
      <p class="eyebrow">${eyebrow}</p>
      <div class="exhead"><h1>Your training days</h1></div>
      <p class="lead">${wiz.edit ? "Rename a day, change the order, add one or remove one." : "Calgoal starts with Push, Pull and Legs: one of each, about 3 days a week. Rename a day, change the order, add one or remove one."}</p>
      ${wiz.edit ? `<p class="note">Equipment: <b>${esc((KITS[wiz.kit] || { label: "not set" }).label)}</b> <button class="linkbtn" data-wiz="setup-kit">Change</button></p>` : ""}
      <ul class="dayedit">${wiz.days.map((d, i) => `<li style="--c:${dayColor(d.key)}">
        <input type="text" id="dn-${d.key}" data-dayname="${i}" value="${esc(d.label)}" maxlength="16" autocomplete="off" aria-label="Name of day ${i + 1}">
        <button class="icon" data-dayup="${i}" aria-label="Move ${esc(d.label)} up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="icon" data-daydown="${i}" aria-label="Move ${esc(d.label)} down" ${i === wiz.days.length - 1 ? "disabled" : ""}>↓</button>
        <button class="icon" data-daydel="${i}" aria-label="Remove ${esc(d.label)}" ${wiz.days.length === 1 ? "disabled" : ""}>×</button></li>`).join("")}</ul>
      <button class="btn ghost" data-dayadd style="justify-self:start" ${wiz.days.length >= MAX_DAYS ? "disabled" : ""}>+ Add a day</button>
      ${wiz.days.length >= MAX_DAYS ? `<p class="note">Six days is the most Calgoal handles.</p>` : ""}
      <div class="wiz-nav"><button class="btn ghost" data-wizback>${wiz.edit ? "Cancel" : "Back"}</button>
        <button class="btn primary" data-wiz="${nextStep}">Next: ${esc(withDay(wiz.days[0].label || "Day 1"))}</button></div>
    </div>`;
    return;
  }

  const di = Number(h.slice(8)), day = wiz.days[di], p = wiz.plan[day.key];
  paint(day.key);
  app.innerHTML = `<div class="setup">
    <p class="eyebrow">${eyebrow}</p>
    <div class="exhead"><h1>${dayHeading(day.label || "Day " + (di + 1))}</h1></div>
    ${p.order.length ? `<p class="lead">${wiz.edit ? "Untick anything you don't want to train. For the rest, choose the hardest step you can do for the sets and reps shown."
      : wiz.exp === "new" ? "We've picked a short plan to start with, at the easiest step of each exercise. If it looks right, just tap Next."
      : "We've ticked a full plan at a level that matches your answer. If it looks right, just tap Next."}</p>
    ${!wiz.edit ? `<p class="note">To change anything, untick an exercise or pick a different starting step. The arrows change the order.</p>` : ""}
    ${day.key === "pull" && wiz.kit && !kitHas(wiz.kit).includes("bar") ? `<p class="note">Pulling exercises need a bar, so for now this day trains your back and core on the floor. A doorway pull-up bar opens up the rest.</p>` : ""}
    <ul class="pick">
      ${p.order.map((id, k) => {
        const e = getEx(id), on = p.on.has(id);
        const also = wiz.days.filter(x => x.key !== day.key && wiz.plan[x.key].on.has(id));
        return `<li class="${on ? "" : "off"}">
          <label class="pick-head" for="pk-${esc(id)}"><input type="checkbox" id="pk-${esc(id)}" data-pick="${esc(id)}" ${on ? "checked" : ""}>
            <span>${esc(e.name)}</span>${needNote(id, wiz.kit) ? `<small>${esc(needNote(id, wiz.kit))}</small>` : also.length ? `<small>also on ${also.map(x => esc(x.label)).join(", ")}</small>` : ""}</label>
          <div class="pick-row"><select id="lv-${esc(id)}" data-lv="${esc(id)}" aria-label="Your level for ${esc(e.name)}" ${on ? "" : "disabled"}>
            ${e.steps.map((s, i) => `<option value="${i}" ${i === wiz.levels[id] ? "selected" : ""}>${i + 1}. ${esc(s[0])}${s[1] ? " · " + esc(s[1]) : ""}</option>`).join("")}
          </select>
          <button class="icon" data-exup="${k}" aria-label="Move ${esc(e.name)} up" ${k === 0 ? "disabled" : ""}>↑</button>
          <button class="icon" data-exdown="${k}" aria-label="Move ${esc(e.name)} down" ${k === p.order.length - 1 ? "disabled" : ""}>↓</button></div></li>`;
      }).join("")}
    </ul>` : `<p class="lead">This day is empty. Start it from a template, or leave it empty and add exercises later.</p>
      <div class="tpls">${TEMPLATES.filter(t => t.ids.length).map(t => `<button class="btn ghost small" data-tplfill="${t.key}">${esc(t.label)}</button>`).join("")}</div>`}
    <p class="note">You can add more exercises later, from a library of ${Object.keys(CATALOG).length} ready-made progressions or your own.</p>
    <div class="wiz-nav"><button class="btn ghost" data-wizback>Back</button>
      ${nextStep ? `<button class="btn primary" data-wiz="${nextStep}">Next: ${esc(withDay(wiz.days[di + 1].label || "Day " + (di + 2)))}</button>`
                 : `<button class="btn primary" data-wizdone>${wiz.edit ? "Save changes" : "Start training"}</button>`}</div>
  </div>`;
}

// ---------- routing & events ----------
function ctxId() {
  const h = location.hash.slice(1);
  if (h.startsWith("ex-")) return h.slice(3);
  const wk = h.match(/^workout-([a-z0-9]+)-(\d+)$/);
  return wk ? dayList(wk[1])[Number(wk[2])] || null : null;
}

let lastCtx = null;
function route(fromNav = true) {
  killTimer();
  if (fromNav) {
    closeCelebration();
    // Moving on from an exercise saves what was typed there; so does a new day.
    const ctx = ctxId(), left = lastCtx && lastCtx !== ctx ? lastCtx : null;
    let saved = null;
    for (const id of Object.keys(state.drafts)) if (id === left || state.drafts[id].d !== today()) {
      const vals = commitDraft(id);
      if (vals && id === left) {
        const e = getEx(id), tg = parseTarget((e.steps[lvl(id)] || [])[1]);
        saved = `Saved ${vals.join(" · ")}${tg && tg.unit === "s" ? "s" : ""} for ${e.name}`;
      }
    }
    lastCtx = ctx;
    if (past && location.hash !== "#date-" + past.date) {
      if (past.changed) { const n = Object.keys(state.logs).filter(id => loggedOn(id, past.date)).length; saved = `${fmtDate(past.date)}: ${plural(n, "exercise")} logged`; }
      past = null;
    }
    if (saved) toast(withNote(saved, unlockNote()));
  }
  const h = location.hash.slice(1);
  const inSetup = h === "setup" || h.startsWith("setup-");
  // Until setup is finished, every address leads to it (except restoring a backup).
  if (!state.setup && !inSetup && h !== "backup") { location.replace("#setup"); return; }
  document.body.classList.toggle("in-setup", inSetup || !state.setup);
  if (fromNav) { editTarget = -1; renaming = false; exTab = "log"; if (!h.startsWith("skill-")) skillPick = null; }
  if (inSetup) { add = null; renderSetup(h); }
  else if (h === "add") { if (fromNav || !add) renderAdd(); }
  else {
    add = null;
    const wk = h.match(/^workout-([a-z0-9]+)-(\d+|done)$/);
    if (h === "backup") renderBackup();
    else if (h === "progress") renderProgress();
    else if (/^date-/.test(h) && isDate(h.slice(5)) && h.slice(5) < today()) renderPast(h.slice(5));
    else if (h === "skills") renderSkills();
    else if (h.startsWith("skill-") && skillById(h.slice(6))) renderSkill(h.slice(6));
    else if (h === "newday") { if (fromNav) nd = null; renderNewDay(); }
    else if (wk && state.plan[wk[1]]) renderWorkout(wk[1], wk[2]);
    else if (h.startsWith("ex-") && getEx(h.slice(3)) && daysOf(h.slice(3)).length) renderEx(h.slice(3));
    else renderDay(state.plan[h] ? h : currentDay);
  }
  // Which chrome to show: day tabs only on a day, no bottom navigation during a workout or setup.
  const view = inSetup || !state.setup ? "setup" : /^workout-[a-z0-9]+-\d+$/.test(h) && document.getElementById("wk-main") ? "workout"
    : document.querySelector(".dayhead") ? "day" : "page";
  document.body.dataset.view = view;
  const tab = h === "progress" || h.startsWith("date-") ? "progress" : h === "skills" || h.startsWith("skill-") ? "skills" : "train";
  document.querySelectorAll(".bnav button").forEach(b => { if (b.id === "nav-" + tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  updateSkillsBadge();
  // A field that was removed while focused never reports losing focus.
  if (!isTyping(document.activeElement)) { clearTimeout(typingT); typingT = setTimeout(() => document.body.classList.remove("typing"), 350); }
  if (fromNav) window.scrollTo(0, 0);
}
const rerender = () => route(false);

document.querySelector(".tabs").addEventListener("click", ev => {
  const t = ev.target.closest(".tab"); if (!t) return;
  if (t.hasAttribute("data-newday")) { location.hash = "newday"; return; }
  currentDay = t.dataset.day;
  if (location.hash === "#" + t.dataset.day) route(); else location.hash = t.dataset.day;
});
for (const [btn, to] of [["nav-train", () => currentDay], ["nav-skills", () => "skills"], ["nav-progress", () => "progress"]]) {
  document.getElementById(btn).addEventListener("click", () => { const h = to(); if (location.hash === "#" + h) window.scrollTo(0, 0); else location.hash = h; });
}
// The bottom bars step aside while the keyboard is open for text.
const isTyping = el => !!el && el.matches && el.matches("textarea, input:not([type=checkbox]):not([type=file])");
// They come back a moment late, or they'd slide under a finger that is tapping Save.
let typingT = 0;
document.addEventListener("focusin", ev => { if (isTyping(ev.target)) { clearTimeout(typingT); document.body.classList.add("typing"); } });
document.addEventListener("focusout", () => { clearTimeout(typingT); typingT = setTimeout(() => document.body.classList.remove("typing"), 350); });

app.addEventListener("mousedown", ev => { if (ev.target.closest("[data-opt]")) ev.preventDefault(); });
app.addEventListener("click", async ev => {
  const t = ev.target;
  const hit = sel => t.closest(sel);
  let el;

  if ((el = hit("[data-opt]"))) { pickOption(Number(el.dataset.opt)); return; }
  if ((el = hit(".demo[role=button]")) && el._ctl) { if (el._ctl.playing) el._ctl.stop(); else el._ctl.play(); return; }
  if ((el = hit("[data-tip]"))) {
    document.querySelectorAll(".c-group.sel").forEach(g => g.classList.remove("sel"));
    el.classList.add("sel");
    const tip = document.getElementById("chart-tip"); if (tip) tip.textContent = el.dataset.tip;
    return;
  }

  if ((el = hit("[data-date]"))) { const d = el.dataset.date; location.hash = d === today() ? suggestDay() : "date-" + d; return; }
  if ((el = hit("[data-bdday]"))) { past.day = el.dataset.bdday; rerender(); return; }
  if ((el = hit("[data-bdsame]"))) {
    pastInputs(el.dataset.bdsame).forEach(i => { i.value = i.placeholder; });
    keepPast(el.dataset.bdsame); return;
  }
  if ((el = hit("[data-extab]"))) { exTab = el.dataset.extab; editTarget = -1; renaming = false; rerender(); return; }

  // logging
  if ((el = hit("[data-inc]"))) {
    const { tg } = logInfo(ctxId()), inp = setInputs()[Number(el.dataset.i)], by = tg && tg.unit === "s" ? 5 : 1;
    // The first tap on an empty set starts from last time's number, or the low end of the target.
    inp.value = inp.value !== "" ? cleanNum(Number(inp.value) + by * Number(el.dataset.inc)) : inp.placeholder || (tg ? tg.lo : 1);
    keepDraft(); return;
  }
  if (hit("[data-same]")) { setInputs().forEach(i => { i.value = i.placeholder; }); keepDraft(); return; }
  if ((el = hit("#wk-main"))) { if (el.dataset.mode === "save") submitLog(); else location.hash = `workout-${currentDay}-${el.dataset.to}`; return; }

  // timer
  if (hit("[data-timer]")) { startTimer(); return; }
  if (hit("[data-tstop]")) { stopTimer(true); return; }
  if (hit("[data-tcancel]")) { stopTimer(false); return; }

  // levels, log entries, steps
  if ((el = hit("[data-level]"))) {
    const id = ctxId(), n = Number(el.dataset.level);
    openStep = -1; editTarget = -1; exTab = "log";
    if (n > lvl(id)) { levelUp(id, n); window.scrollTo(0, 0); return; }
    setLevel(id, n);
    toast(withNote(`Now on ${getEx(id).steps[n][0]}`, unlockNote()));
    rerender(); return;
  }
  if ((el = hit("[data-levelfor]"))) {
    levelUp(el.dataset.levelfor, lvl(el.dataset.levelfor) + 1); return;
  }
  if ((el = hit("[data-dellog]"))) {
    const id = ctxId();
    if (state.logs[id]) { state.logs[id].splice(Number(el.dataset.dellog), 1); if (!state.logs[id].length) delete state.logs[id]; persist(); }
    rerender(); return;
  }
  if ((el = hit("[data-set]"))) { setLevel(ctxId(), Number(el.dataset.set)); openStep = -1; editTarget = -1; const note = unlockNote(); if (note) toast(note); rerender(); return; }
  if ((el = hit("[data-edittarget]"))) { editTarget = Number(el.dataset.edittarget); rerender(); const i = document.getElementById("tg-in"); if (i) i.focus(); return; }
  if ((el = hit("[data-savetarget]"))) {
    const id = ctxId(), i = Number(el.dataset.savetarget);
    const val = str(document.getElementById("tg-in").value.replace(/\s*[xX*]\s*(?=\d)/g, " × "), 40);
    if (!parseTarget(val)) {
      const err = document.getElementById("tg-err");
      err.textContent = "Calgoal can't read that. Start with the sets and reps, like 3 × 10 or 3 × 30s."; err.hidden = false; return;
    }
    const o = Object.assign({}, state.targets[id]);
    if (val === baseEx(id).steps[i][1]) delete o[i]; else o[i] = val;
    if (Object.keys(o).length) state.targets[id] = o; else delete state.targets[id];
    persist(); editTarget = -1; rerender(); toast(withNote("Target saved", unlockNote())); return;
  }
  if ((el = hit("[data-resettarget]"))) {
    const id = ctxId(), o = Object.assign({}, state.targets[id]);
    delete o[Number(el.dataset.resettarget)];
    if (Object.keys(o).length) state.targets[id] = o; else delete state.targets[id];
    persist(); editTarget = -1; rerender(); return;
  }
  if (hit("[data-rename]")) { renaming = true; rerender(); const i = document.getElementById("nm-in"); if (i) { i.focus(); i.select(); } return; }
  if (hit("[data-savename]")) {
    const id = ctxId(), val = str(document.getElementById("nm-in").value, 60);
    if (!val || val === baseEx(id).name) delete state.names[id]; else state.names[id] = val;
    persist(); renaming = false; rerender(); return;
  }
  if (hit("[data-resetname]")) { delete state.names[ctxId()]; persist(); renaming = false; rerender(); return; }
  if ((el = hit("[data-step]"))) { const i = Number(el.dataset.step); openStep = openStep === i ? -1 : i; editTarget = -1; rerender(); return; }

  // navigation
  if ((el = hit("[data-go]"))) { openStep = null; location.hash = "ex-" + el.dataset.go; return; }
  if (hit("[data-back]")) { location.hash = currentDay; return; }
  if (hit("[data-add]")) { location.hash = "add"; return; }
  if (hit("[data-backup]")) { location.hash = "backup"; return; }
  if (hit("[data-progress]")) { location.hash = "progress"; return; }
  if (hit("[data-workout]")) { workoutStart(currentDay); return; }
  if ((el = hit("[data-wk]"))) { location.hash = `workout-${currentDay}-${el.dataset.wk}`; return; }
  if (hit("[data-snooze]")) { state.snooze = shiftDate(today(), 7); persist(); rerender(); return; }

  // skills
  if ((el = hit("[data-skillgo]"))) { location.hash = "skill-" + el.dataset.skillgo; return; }
  if (hit("[data-skills]")) { location.hash = "skills"; return; }
  if ((el = hit("[data-skillpick]"))) { skillPick = el.dataset.skillpick; rerender(); return; }
  if ((el = hit("[data-skillstart]"))) {
    const sk = skillById(el.dataset.skillstart);
    setLevel(sk.ex, sk.at); unlockNote();
    toast(`Now on ${getEx(sk.ex).steps[sk.at][0]}`);
    openStep = null; currentDay = daysOf(sk.ex).includes(currentDay) ? currentDay : daysOf(sk.ex)[0];
    location.hash = "ex-" + sk.ex; return;
  }
  if ((el = hit("[data-skilladd]"))) {
    const sk = skillById(el.dataset.skilladd), d = el.dataset.d;
    if (!state.plan[d]) return;
    if (!dayList(d).includes(sk.ex)) state.plan[d].push(sk.ex);
    if (CATALOG[sk.ex] || lvl(sk.ex) < sk.at) state.levels[sk.ex] = sk.at;
    persist(); unlockNote(); skillPick = null;
    toast(`${sk.name} added to ${dayName(d)}`);
    openStep = null; currentDay = d;
    location.hash = "ex-" + sk.ex; return;
  }

  // library and new days
  if ((el = hit("[data-lib]")) && add) {
    const id = el.dataset.lib, g = el.closest("[data-group]");
    add.fromLib = true; add.libOpen = g ? g.dataset.group : null;
    chooseMatch({ name: getEx(id).name, id, step: -1 });
    document.getElementById("q").scrollIntoView({ block: "start" });
    return;
  }
  if (hit("[data-libback]") && add) {
    const q = document.getElementById("q"); q.value = add.query = "";
    add.phase = "idle"; add.match = null; add.result = null; add.fromLib = false;
    renderAddBody();
    const g = document.querySelector(`[data-group="${add.libOpen}"]`); if (g) g.scrollIntoView({ block: "start" });
    return;
  }
  if (hit("[data-newday]")) { location.hash = "newday"; return; }
  if ((el = hit("[data-tpl]")) && nd) {
    const tp = TEMPLATES.find(x => x.key === el.dataset.tpl), pk = pickFrom(tp.ids, state.kit, 5);
    nd.tpl = tp.key; nd.order = pk.order; nd.on = pk.on;
    if (!nd.touched) {
      let name = tp.day || "Day " + (state.days.length + 1);
      if (state.days.some(d => d.label.toLowerCase() === name.toLowerCase())) name = str(name, 14) + " 2";
      nd.name = name;
    }
    rerender();
    const f = document.getElementById("nd-form"); if (f) f.scrollIntoView({ block: "start", behavior: REDUCE_MOTION ? "auto" : "smooth" });
    return;
  }
  if (hit("[data-ndsave]") && nd) {
    if (state.days.length >= MAX_DAYS) return;
    let n = 4; while (state.plan["d" + n]) n++;
    const key = "d" + n, label = str(nd.name, 16) || "Day " + (state.days.length + 1);
    const ids = nd.order.filter(id => nd.on.has(id));
    for (const id of ids) state.levels[id] = startLevel(id);
    state.days.push({ key, label });
    state.plan[key] = ids;
    persist();
    currentDay = key; nd = null;
    renderTabs();
    location.hash = key;
    toast(ids.length ? `${withDay(label)} added` : `${withDay(label)} added. Tap Add an exercise to fill it.`);
    return;
  }
  if (wiz && (el = hit("[data-tplfill]"))) { fillFromTemplate(Number(location.hash.slice(9)), el.dataset.tplfill); rerender(); return; }

  // add exercise
  if (hit("[data-find]")) { findLadder(); return; }
  if (hit("[data-manual]")) { add.phase = "manual"; add.msg = ""; renderAddBody(); return; }
  if (hit("[data-save]") && add && add.result && add.days.size) { addToDays(add.resultId, Number(document.getElementById("startlvl").value) || 0); return; }
  if (hit("[data-savemanual]") && add && add.days.size) {
    const steps = parseManual(add.manualText), name = add.query.trim();
    if (!name || !steps.length) { const ta = document.getElementById("manual"); if (ta) ta.focus(); return; }
    const id = newId(name);
    state.custom[id] = { name, focus: "", start: 0, steps, related: [], alts: [] };
    addToDays(id, 0); return;
  }
  if ((el = hit("[data-jumpto]")) && add && add.match) {
    const id = add.match.id;
    setLevel(id, Number(el.dataset.jumpto));
    openStep = null; currentDay = daysOf(id).includes(currentDay) ? currentDay : daysOf(id)[0];
    location.hash = "ex-" + id; return;
  }
  if (hit("[data-addexisting]") && add && add.match) {
    const id = add.match.id;
    for (const d of add.days) if (state.plan[d] && !dayList(d).includes(id)) state.plan[d].push(id);
    persist(); openStep = null; currentDay = dayKeys().find(d => add.days.has(d)) || currentDay;
    location.hash = "ex-" + id; return;
  }
  if ((el = hit("[data-remove]"))) {
    const id = ctxId(), d = el.dataset.remove;
    state.plan[d] = state.plan[d].filter(x => x !== id);
    // A self-written exercise that is on no day any more is deleted for good; built-in ones keep their level and log.
    if (state.custom[id] && !daysOf(id).length) { delete state.custom[id]; delete state.levels[id]; delete state.logs[id]; delete state.names[id]; delete state.targets[id]; }
    persist();
    toast(`Removed from ${dayName(d)}`);
    if (daysOf(id).length) rerender(); else location.hash = d;
    return;
  }

  // setup and plan editing
  if ((el = hit("[data-wiz]"))) { location.hash = el.dataset.wiz; return; }
  if ((el = hit("[data-exp]")) && wiz) { applyExperience(el.dataset.exp); location.hash = "setup-kit"; return; }
  if ((el = hit("[data-kit]")) && wiz) {
    wiz.kit = el.dataset.kit;
    if (!wiz.edit) buildFirstPlan();
    location.hash = "setup-days"; return;
  }
  if (hit("[data-wizback]") && wiz) {
    const steps = wizSteps(), i = steps.indexOf(location.hash.slice(1));
    if (wiz.edit && i <= 0) { currentDay = wiz.returnDay; wiz = null; location.hash = currentDay; } else location.hash = steps[Math.max(0, i - 1)];
    return;
  }
  if (hit("[data-wizdone]") && wiz) { finishWizard(); return; }
  if (hit("[data-editplan]")) { startWizard(true); location.hash = "setup-days"; return; }
  if (wiz && (el = hit("[data-dayup], [data-daydown]"))) {
    const i = Number(el.dataset.dayup ?? el.dataset.daydown), j = el.dataset.dayup != null ? i - 1 : i + 1;
    if (wiz.days[j]) { [wiz.days[i], wiz.days[j]] = [wiz.days[j], wiz.days[i]]; rerender(); }
    return;
  }
  if (wiz && (el = hit("[data-daydel]"))) {
    if (wiz.days.length > 1) { const [gone] = wiz.days.splice(Number(el.dataset.daydel), 1); delete wiz.plan[gone.key]; rerender(); }
    return;
  }
  if (wiz && hit("[data-dayadd]")) {
    if (wiz.days.length >= MAX_DAYS) return;
    const used = new Set([...wiz.days.map(d => d.key), ...dayKeys()]);
    let n = 4; while (used.has("d" + n)) n++;
    wiz.days.push({ key: "d" + n, label: "Day " + (wiz.days.length + 1) });
    wiz.plan["d" + n] = { order: [], on: new Set() };
    rerender();
    const i = document.getElementById("dn-d" + n); if (i) { i.focus(); i.select(); }
    return;
  }
  if (wiz && (el = hit("[data-exup], [data-exdown]"))) {
    const day = wiz.days[Number(location.hash.slice(9))], o = day && wiz.plan[day.key].order;
    const i = Number(el.dataset.exup ?? el.dataset.exdown), j = el.dataset.exup != null ? i - 1 : i + 1;
    if (o && o[j] != null) { [o[i], o[j]] = [o[j], o[i]]; rerender(); }
    return;
  }

  // backup and data
  if (hit("[data-resetask]")) {
    document.getElementById("reset-box").innerHTML = `<div class="confirm"><span>Reset every level to its starting step?</span>
      <div class="btns"><button class="btn primary" data-resetdo>Reset levels</button><button class="btn ghost" data-resetno>Cancel</button></div></div>`;
    return;
  }
  if (hit("[data-resetno]")) { rerender(); return; }
  if (hit("[data-resetdo]")) { state.levels = {}; persist(); rerender(); toast("Levels reset to their starting steps"); return; }
  if (hit("[data-dl]")) {
    markBackedUp();
    if (NATIVE) {
      // In the Android app: write the file, then let the person pick where to keep it (Drive, Files, email...).
      try {
        const r = await Capacitor.nativePromise("Filesystem", "writeFile", { path: `calgoal-backup-${today()}.json`, data: backupText(), directory: "CACHE", encoding: "utf8" });
        await Capacitor.nativePromise("Share", "share", { title: "Calgoal backup", dialogTitle: "Save your Calgoal backup", files: [r.uri] });
        toast("Backup ready. Keep it somewhere safe.");
      } catch (e) {
        if (!/cancel/i.test(String((e && e.message) || e))) toast("Couldn't save the file. Use Copy backup text instead.");
      }
      return;
    }
    const blob = new Blob([backupText()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `calgoal-backup-${today()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast("Backup file saved to Downloads"); return;
  }
  if (hit("[data-copy]")) {
    const before = state.backupAt;
    markBackedUp();
    if (await copyText(backupText())) toast("Backup copied. Paste it somewhere safe.");
    else { state.backupAt = before; persist(); toast("Couldn't copy. Use Save backup file instead."); }
    return;
  }
  if (hit("[data-restore]")) { checkRestore(); return; }
  if (hit("[data-cancelrestore]")) { pendingRestore = null; document.getElementById("bk-msg").innerHTML = ""; return; }
  if (hit("[data-confirmrestore]") && pendingRestore) {
    state = pendingRestore; pendingRestore = null; wiz = null;
    state.backupAt = today();
    persist();
    currentDay = suggestDay();
    renderTabs();
    unlockNote();
    toast("Backup restored"); location.hash = currentDay; return;
  }
});

app.addEventListener("submit", ev => {
  if (ev.target.id !== "logform") return;
  ev.preventDefault();
  submitLog();
});

// Setup screens: ticking an exercise, choosing its level, naming a day.
app.addEventListener("change", ev => {
  const t = ev.target;
  if (nd && t.matches("[data-ndpick]")) {
    if (t.checked) nd.on.add(t.dataset.ndpick); else nd.on.delete(t.dataset.ndpick);
    t.closest("li").classList.toggle("off", !t.checked);
    return;
  }
  if (!wiz) return;
  if (t.matches("[data-pick]")) {
    const day = wiz.days[Number(location.hash.slice(9))];
    if (!day) return;
    const on = wiz.plan[day.key].on;
    if (t.checked) on.add(t.dataset.pick); else on.delete(t.dataset.pick);
    const li = t.closest("li");
    li.classList.toggle("off", !t.checked);
    li.querySelector("select").disabled = !t.checked;
  } else if (t.matches("[data-lv]")) {
    wiz.levels[t.dataset.lv] = Number(t.value) || 0;
  }
});
app.addEventListener("input", ev => {
  if (ev.target.closest("#logform")) { keepDraft(); return; }
  if (ev.target.matches("[data-bd]")) { keepPast(ev.target.dataset.bd); return; }
  if (nd && ev.target.id === "nd-name") {
    nd.name = ev.target.value; nd.touched = true;
    const b = document.getElementById("nd-save"); if (b) b.textContent = "Add " + withDay(nd.name.trim() || "this");
    return;
  }
  if (wiz && ev.target.matches("[data-dayname]")) wiz.days[Number(ev.target.dataset.dayname)].label = ev.target.value;
});
app.addEventListener("keydown", ev => {
  if (ev.key !== "Enter") return;
  if (ev.target.matches("[data-bd]")) {
    ev.preventDefault();
    const a = [...document.querySelectorAll("#past input")], next = a[a.indexOf(ev.target) + 1];
    if (next) next.focus(); else ev.target.blur();
    return;
  }
  if (ev.target.matches("#logform input")) {
    ev.preventDefault();
    const a = setInputs(), next = a[a.indexOf(ev.target) + 1];
    if (next) next.focus(); else submitLog();
    return;
  }
  if (ev.target.id === "tg-in") { ev.preventDefault(); const b = app.querySelector("[data-savetarget]"); if (b) b.click(); }
  if (ev.target.id === "nd-name") { ev.preventDefault(); ev.target.blur(); }
  if (ev.target.id === "nm-in") { ev.preventDefault(); const b = app.querySelector("[data-savename]"); if (b) b.click(); }
  if (ev.target.matches(".c-group")) ev.target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
});

// ---------- start ----------
try { const saved = localStorage.getItem(LS_KEY); if (saved) state = normalizeState(JSON.parse(saved)); } catch (e) {}
window.addEventListener("hashchange", () => route(true));
const startHash = location.hash.slice(1);
currentDay = state.plan[startHash] ? startHash : suggestDay();
renderTabs();
unlockNote();
route(true);

// The Android app already has every file built in, so it skips the offline cache.
if (!NATIVE && "serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

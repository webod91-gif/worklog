// 새 주차를 만들기 전 확인 화면 (CLAUDE.md 5.5). 직전 주차에서 남은 업무를 그 자리에서 처리한다.
// 여기서 고친 값은 모두 직전 주차 기준으로 저장된다(완료하면 doneWeek = 직전 주차).
import { app } from "./app.js?v=64";
import { el, toast } from "./dom.js?v=64";
import { reviewItems } from "../core/review.js?v=64";
import { applyStatus, isStruck } from "../core/rules.js?v=64";
import { weekDaysMonToFri, md, diffDays } from "../core/dates.js?v=64";

const CATS = [
  ["progressMissing", "진행을 적지 않은 프로젝트", "지난주 진행이 비어 있습니다."],
  ["delayed", "지연 신호 프로젝트", "다음 주 계획을 적거나 신호등을 바꿀 수 있습니다."],
  ["recurringMissed", "체크하지 않은 반복 업무", "지난주에 했다면 수행한 요일을 누르세요."],
  ["dueImminent", "마감이 지났거나 임박한 주간 업무", "다음 주 금요일까지 마감입니다."],
  ["waiting", "회신 대기 중인 업무", ""],
];

/** [새 주차 만들기] → 확인할 업무가 있으면 확인 화면, 없으면 바로 만든다. */
export function startNewWeek(weekId) {
  const { state } = app;
  if (state.data.weeks.includes(weekId)) { state.weekId = weekId; app.setView("week"); return; }
  const prev = state.data.weeks.filter((w) => w < weekId).sort().pop();
  const items = prev ? reviewItems(state.data, prev) : [];
  if (!items.length) {
    app.createWeek(weekId);
    if (prev) toast(`지난주 남은 업무가 없습니다 · ${app.shortWeek(weekId)}를 만들었습니다`);
    return;
  }
  state.review = { target: weekId, prev, items: items.map((i) => ({ category: i.category, taskId: i.taskId })), done: {}, undo: {} };
  app.setView("review");
}

// 규칙: 이 화면의 버튼은 "실제로 바꾸는 동작"만 둔다. 아무것도 하지 않으면 미완료 업무는 그대로 다음 주로 넘어간다.
// 주차는 [N주차 만들기] 하나로 만든다(처리 여부와 관계없음). [취소]는 주차를 만들지 않고 돌아간다.
function create() {
  const { state } = app;
  const r = state.review;
  if (!r) return app.setView("week");
  state.review = null;
  app.createWeek(r.target);
}
function cancel() {
  app.state.review = null;
  app.setView("week");
}

export function renderReview() {
  const { state } = app;
  const r = state.review;
  if (!r) { state.view = "week"; return el("div"); }
  const task = (id) => state.data.tasks.find((t) => t.id === id);
  const makeBtn = () => el("button", { class: "tb pri", attrs: { type: "button" }, text: `${app.shortWeek(r.target)} 만들기`, on: { click: create } });
  const cancelBtn = () => el("button", { class: "tb", attrs: { type: "button" }, text: "취소", on: { click: cancel } });

  const head = el("div", { class: "hd" },
    el("div", { class: "ttl" },
      el("h1", { text: `${app.shortWeek(r.target)} 만들기` }),
      el("span", { class: "range", text: `지난주(${app.shortWeek(r.prev)})에 남은 업무를 확인하세요` })),
    el("div", { class: "tools" }, cancelBtn(), makeBtn()));

  const rule = el("ul", { class: "rv-rule" },
    el("li", { text: "그대로 두면 미완료 업무는 다음 주로 넘어갑니다. 모두 처리하지 않아도 주차를 만들 수 있습니다." }),
    el("li", { text: `여기서 바꾼 내용은 ${app.shortWeek(r.prev)} 기록으로 저장됩니다.` }));

  const out = [head, rule];
  for (const [cat, title, hint] of CATS) {
    const its = r.items.filter((i) => i.category === cat).filter((i) => { const t = task(i.taskId); return t && !t.deleted; });
    if (!its.length) continue;
    const sec = el("section", { class: "card review", attrs: { "data-kind": catKind(cat) } },
      el("div", { class: "st" }, el("h2", { text: title }), el("span", { class: "sm", text: `${its.length}건` + (hint ? ` · ${hint}` : "") })));
    its.forEach((i) => sec.append(itemRow(i, task(i.taskId))));
    out.push(sec);
  }
  out.push(el("div", { class: "rv-foot" }, cancelBtn(), makeBtn()));
  return el("div", { class: "review-page" }, ...out);
}

const key = (i) => i.category + "|" + i.taskId;
const catKind = (c) => (c === "recurringMissed" ? "recurring" : c === "dueImminent" || c === "waiting" ? "adhoc" : "project");
const STATUS_FIELDS = ["status", "doneWeek", "doneDate", "stoppedWeek", "stoppedDate", "waitingSince"];

function mark(i, label) {
  app.state.review.done[key(i)] = label;
  app.render();
}
function touch(t) { t.updatedAt = new Date().toISOString(); }
function setStatus(i, t, status, label) {
  const { state } = app;
  state.review.undo[key(i)] = Object.fromEntries(STATUS_FIELDS.map((f) => [f, t[f] ?? null]));
  applyStatus(t, status, { weekId: state.review.prev, today: state.today });
  touch(t);
  if (status === "done") state.animateTaskId = t.id;
  mark(i, label);
}
function undoStatus(i, t) {
  const { state } = app;
  const snap = state.review.undo[key(i)];
  if (snap) { Object.assign(t, snap); touch(t); }
  delete state.review.undo[key(i)];
  delete state.review.done[key(i)];
  app.render();
}

function itemRow(i, t) {
  const { state } = app;
  const prev = state.review.prev;
  const doneLabel = state.review.done[key(i)];
  const row = el("div", { class: "rv-row" + (doneLabel ? " handled" : ""), attrs: { "data-tid": t.id } });
  const struck = t.type === "recurring" ? isStruck(t, app.getEntryAt(t.id, prev)) : t.status === "done";
  const meta = el("div", { class: "rv-meta" });
  const name = el("div", { class: "rv-name" }, el("span", { class: "rv-title" }, app.struckText(t.title, t.id, struck)), meta);
  const acts = el("div", { class: "rv-acts" });
  const btn = (label, fn, pri) => el("button", { class: "tb sm" + (pri ? " pri" : ""), text: label, attrs: { type: "button" }, on: { click: fn } });
  const body = el("div", { class: "rv-body" });

  switch (i.category) {
    case "progressMissing": {
      if (t.targetDate) meta.append(el("span", { text: "목표" }), ...app.dueEls(t.targetDate, false));
      body.append(app.makeEditable({
        get: () => (app.getEntryAt(t.id, prev) || {}).progress || "",
        set: (v) => { const e = app.ensureEntry(t.id, prev); e.progress = v; e.updatedAt = new Date().toISOString(); if (v.trim()) state.review.done[key(i)] = "진행 입력함"; },
        placeholder: `${app.shortWeek(prev)} 진행을 입력하세요`, label: `${t.title} — ${app.shortWeek(prev)} 진행`, boxed: true,
      }));
      acts.append(btn("보류로 변경", () => setStatus(i, t, "hold", "보류로 변경함")), btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함")));
      break;
    }
    case "delayed": {
      const e = app.getEntryAt(t.id, prev) || {};
      body.append(el("div", { class: "rv-line" }, el("span", { class: "lab", text: "신호등" }), healthSegs(i, t, e.health)));
      body.append(app.makeEditable({
        get: () => (app.getEntryAt(t.id, prev) || {}).nextPlan || "",
        set: (v) => { const x = app.ensureEntry(t.id, prev); x.nextPlan = v; x.updatedAt = new Date().toISOString(); if (v.trim()) state.review.done[key(i)] = "다음 주 계획 입력함"; },
        placeholder: "다음 주 계획을 입력하세요", label: `${t.title} — 다음 주 계획`, boxed: true,
      }));
      break;
    }
    case "recurringMissed": {
      meta.append(el("span", { text: app.cycleLabel(t) }));
      const e = app.getEntryAt(t.id, prev) || {};
      const days = weekDaysMonToFri(prev);
      const grid = el("div", { class: "rv-days" });
      app.DAYS.forEach((dk, n) => {
        const on = t.cycle === "daily" ? !!(e.checks && e.checks[dk]) : e.doneDay === dk;
        grid.append(el("button", { class: "rv-day" + (on ? " on" : ""), attrs: { type: "button", "aria-pressed": String(on), "aria-label": `${app.DAY_KO[dk]} ${md(days[n])} 수행` },
          on: { click: () => toggleDay(i, t, dk) } }, el("span", { class: "bx" + (on ? " on" : t.cycle === "daily" ? "" : " lt") }), el("small", { text: `${app.DAY_KO[dk]} ${md(days[n])}` })));
      });
      body.append(grid);
      break;
    }
    case "dueImminent": {
      if (t.department) meta.append(el("span", { text: t.department }));
      meta.append(el("span", { class: "rv-due" }, ...app.dueEls(t.dueDate, t.status === "done", t.dueTime)), app.statusBadge(t));
      const df = app.dateField("due", t.dueDate, { label: "마감일 고르기" });
      const di = df.input;
      di.classList.add("rv-date");
      di.setAttribute("aria-label", "마감일 바꾸기");
      const apply = () => changeDue(i, t, di.value);
      di.addEventListener("change", apply);
      di.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); di.blur(); } });
      acts.append(el("label", { class: "rv-dl" }, el("span", { text: "마감일" }), df), btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함")));
      break;
    }
    case "waiting": {
      if (t.department) meta.append(el("span", { text: t.department }));
      const days = t.waitingSince ? Math.max(0, diffDays(t.waitingSince, state.today)) : null;
      meta.append(el("span", { class: "badge bc", text: days != null ? `대기 ${days}일` : "회신 대기" }), el("span", { text: t.waitingFor || "대기 대상 미입력" }));
      acts.append(btn("진행중으로 변경", () => setStatus(i, t, "doing", "진행중으로 변경함")), btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함")));
      break;
    }
  }
  if (doneLabel) {
    acts.replaceChildren(el("span", { class: "rv-done", text: "✓ " + doneLabel }));
    if (state.review.undo[key(i)]) acts.append(el("button", { class: "link", text: "되돌리기", attrs: { type: "button" }, on: { click: () => undoStatus(i, t) } }));
  }
  if (!meta.childNodes.length) meta.remove();
  row.append(name, acts, body);
  return row;
}

function healthSegs(i, t, cur) {
  const segs = el("div", { class: "segs sm", attrs: { role: "radiogroup", "aria-label": "신호등" } });
  [["green", "정상"], ["yellow", "주의"], ["red", "지연"]].forEach(([v, l]) => {
    segs.append(el("button", { class: "seg" + (cur === v ? " on" : ""), text: l, attrs: { type: "button", role: "radio", "aria-checked": String(cur === v) },
      on: { click: () => {
        const e = app.ensureEntry(t.id, app.state.review.prev);
        e.health = v; e.updatedAt = new Date().toISOString();
        mark(i, `신호등 ${l}`);
      } } }));
  });
  return segs;
}

function toggleDay(i, t, dk) {
  const prev = app.state.review.prev;
  const e = app.ensureEntry(t.id, prev);
  if (t.cycle === "daily") {
    e.checks = e.checks || { mon: false, tue: false, wed: false, thu: false, fri: false };
    e.checks[dk] = !e.checks[dk];
  } else e.doneDay = e.doneDay === dk ? null : dk;
  e.updatedAt = new Date().toISOString();
  if (isStruck(t, e)) { app.state.animateTaskId = t.id; mark(i, "수행 체크함"); }
  else { delete app.state.review.done[key(i)]; app.render(); }
}

function changeDue(i, t, value) {
  const nd = app.normDate(value);
  if (!nd) { toast("날짜를 읽지 못했습니다. 9.25 또는 2026-09-25처럼 입력하세요"); return; }
  if (nd === t.dueDate) return;
  app.setDue(t, nd);
  mark(i, `마감 ${md(nd)}로 변경함`);
}

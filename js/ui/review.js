// 주간 마감 점검 화면 (CLAUDE.md 5.5). 새 주차를 만들기 전에 직전 주차에서 빠진 업무를 처리한다.
// 여기서 고친 값은 모두 직전 주차 기준으로 저장된다(완료하면 doneWeek = 직전 주차).
import { app } from "./app.js?v=22";
import { el, toast } from "./dom.js?v=22";
import { reviewItems } from "../core/review.js?v=22";
import { applyStatus, isStruck } from "../core/rules.js?v=22";
import { weekDaysMonToFri, md, diffDays } from "../core/dates.js?v=22";

const CATS = [
  ["progressMissing", "진척 미기재 프로젝트", "진행 중인데 지난주 진척사항이 비어 있습니다."],
  ["delayed", "지연 신호 프로젝트", "지난주 신호등이 지연입니다. 차주 계획을 적거나 신호등을 바꾸세요."],
  ["recurringMissed", "미수행 반복 업무", "지난주에 해야 했는데 체크되지 않았습니다."],
  ["dueImminent", "마감 초과·임박 주간 업무", "마감이 지났거나 다음 주 금요일까지입니다."],
  ["waiting", "회신 대기 업무", "회신을 기다리는 중입니다."],
];

/** [새 주차 만들기] → 점검할 게 있으면 점검 화면, 없으면 바로 만든다. */
export function startNewWeek(weekId) {
  const { state } = app;
  if (state.data.weeks.includes(weekId)) { state.weekId = weekId; app.setView("week"); return; }
  const prev = state.data.weeks.filter((w) => w < weekId).sort().pop();
  const items = prev ? reviewItems(state.data, prev) : [];
  if (!items.length) {
    app.createWeek(weekId);
    if (prev) toast(`지난주 빠진 업무가 없습니다 · ${app.shortWeek(weekId)}를 만들었습니다`);
    return;
  }
  state.review = { target: weekId, prev, items: items.map((i) => ({ category: i.category, taskId: i.taskId })), done: {} };
  app.setView("review");
}

function finish(skip) {
  const { state } = app;
  const r = state.review;
  if (!r) return app.setView("week");
  state.review = null;
  app.createWeek(r.target);
  if (skip) toast(`점검을 건너뛰고 ${app.shortWeek(r.target)}를 만들었습니다`);
}

export function renderReview() {
  const { state } = app;
  const r = state.review;
  if (!r) { state.view = "week"; return el("div"); }
  const task = (id) => state.data.tasks.find((t) => t.id === id);
  const left = r.items.filter((i) => !r.done[key(i)]).length;

  const head = el("div", { class: "hd" },
    el("div", { class: "ttl" },
      el("h1", { text: "지난주 점검" }),
      el("span", { class: "range", text: `${app.fullWeek(r.prev)} · ${app.shortWeek(r.target)}를 만들기 전에 확인합니다` })),
    el("div", { class: "tools" },
      el("button", { class: "tb", attrs: { type: "button" }, text: "점검 건너뛰기", on: { click: () => finish(true) } }),
      el("button", { class: "tb pri", attrs: { type: "button" }, text: "점검 마치고 주차 만들기", on: { click: () => finish(false) } })));

  const intro = el("div", { class: "banner" }, el("span", { class: "btext",
    text: left ? `처리할 항목 ${left}개가 남았습니다. 모두 처리하지 않아도 주차를 만들 수 있습니다. 여기서 고친 내용은 ${app.shortWeek(r.prev)}에 저장됩니다.`
      : "모든 항목을 처리했습니다. [점검 마치고 주차 만들기]를 누르세요." }));

  const out = [head, intro];
  for (const [cat, title, hint] of CATS) {
    const its = r.items.filter((i) => i.category === cat).filter((i) => { const t = task(i.taskId); return t && !t.deleted; });
    if (!its.length) continue;
    const sec = el("section", { class: "card review", attrs: { "data-kind": catKind(cat) } },
      el("div", { class: "st" }, el("h2", { text: title }), el("span", { class: "sm", text: `${its.length}건 · ${hint}` })));
    its.forEach((i) => sec.append(itemRow(i, task(i.taskId))));
    out.push(sec);
  }
  out.push(el("div", { class: "rv-foot" },
    el("button", { class: "tb", attrs: { type: "button" }, text: "점검 건너뛰기", on: { click: () => finish(true) } }),
    el("button", { class: "tb pri", attrs: { type: "button" }, text: "점검 마치고 주차 만들기", on: { click: () => finish(false) } })));
  return el("div", { class: "review-page" }, ...out);
}

const key = (i) => i.category + "|" + i.taskId;
const catKind = (c) => (c === "recurringMissed" ? "recurring" : c === "dueImminent" || c === "waiting" ? "adhoc" : "project");

function mark(i, label) {
  app.state.review.done[key(i)] = label;
  app.render();
}
function touch(t) { t.updatedAt = new Date().toISOString(); }
function setStatus(i, t, status, label) {
  const { state } = app;
  applyStatus(t, status, { weekId: state.review.prev, today: state.today });
  touch(t);
  if (status === "done") state.animateTaskId = t.id;
  mark(i, label);
}

function itemRow(i, t) {
  const { state } = app;
  const prev = state.review.prev;
  const doneLabel = state.review.done[key(i)];
  const row = el("div", { class: "rv-row" + (doneLabel ? " handled" : "") });
  const struck = t.type === "recurring" ? isStruck(t, app.getEntryAt(t.id, prev)) : t.status === "done";
  const name = el("div", { class: "rv-name" },
    el("span", { class: "rv-title" }, app.struckText(t.title, t.id, struck)),
    t.department ? el("span", { class: "rv-sub", text: t.department }) : null);
  const acts = el("div", { class: "rv-acts" });
  const btn = (label, fn, pri) => el("button", { class: "tb sm" + (pri ? " pri" : ""), text: label, attrs: { type: "button" }, on: { click: fn } });
  const body = el("div", { class: "rv-body" });

  switch (i.category) {
    case "progressMissing": {
      body.append(app.makeEditable({
        get: () => (app.getEntryAt(t.id, prev) || {}).progress || "",
        set: (v) => { const e = app.ensureEntry(t.id, prev); e.progress = v; e.updatedAt = new Date().toISOString(); if (v.trim()) state.review.done[key(i)] = "진척 입력함"; },
        placeholder: "지난주 진척을 입력하세요", label: `${t.title} — ${app.shortWeek(prev)} 진척`, boxed: true,
      }));
      acts.append(btn("보류로 변경", () => setStatus(i, t, "hold", "보류로 변경함")), btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함"), true));
      break;
    }
    case "delayed": {
      const e = app.getEntryAt(t.id, prev) || {};
      body.append(el("div", { class: "rv-line" }, el("span", { class: "lab", text: "신호등" }), healthSegs(i, t, e.health)));
      body.append(app.makeEditable({
        get: () => (app.getEntryAt(t.id, prev) || {}).nextPlan || "",
        set: (v) => { const x = app.ensureEntry(t.id, prev); x.nextPlan = v; x.updatedAt = new Date().toISOString(); if (v.trim()) state.review.done[key(i)] = "차주 계획 입력함"; },
        placeholder: "차주 계획을 입력하세요", label: `${t.title} — 차주 계획`, boxed: true,
      }));
      break;
    }
    case "recurringMissed": {
      const e = app.getEntryAt(t.id, prev) || {};
      const days = weekDaysMonToFri(prev);
      const grid = el("div", { class: "rv-days" });
      app.DAYS.forEach((dk, n) => {
        const on = t.cycle === "daily" ? !!(e.checks && e.checks[dk]) : e.doneDay === dk;
        grid.append(el("button", { class: "rv-day" + (on ? " on" : ""), attrs: { type: "button", "aria-pressed": String(on), "aria-label": `${app.DAY_KO[dk]} ${md(days[n])} 수행` },
          on: { click: () => toggleDay(i, t, dk) } }, el("span", { class: "bx" + (on ? " on" : t.cycle === "daily" ? "" : " lt") }), el("small", { text: `${app.DAY_KO[dk]} ${md(days[n])}` })));
      });
      body.append(el("div", { class: "rv-line" }, el("span", { class: "lab", text: app.cycleLabel(t) }), grid));
      acts.append(btn("그대로 넘김", () => mark(i, "그대로 넘김")));
      break;
    }
    case "dueImminent": {
      body.append(el("div", { class: "rv-line" }, el("span", { class: "lab", text: "마감" }), ...app.dueEls(t.dueDate, t.status === "done"), app.statusBadge(t)));
      const di = app.dateInput("due", t.dueDate);
      di.classList.add("rv-date");
      acts.append(btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함"), true),
        el("span", { class: "rv-due" }, di, btn("마감일 변경", () => changeDue(i, t, di.value))),
        btn("그대로 이월", () => mark(i, "그대로 이월")));
      break;
    }
    case "waiting": {
      const days = t.waitingSince ? Math.max(0, diffDays(t.waitingSince, state.today)) : null;
      body.append(el("div", { class: "rv-line" }, el("span", { class: "badge bc", text: days != null ? `대기 ${days}일` : "회신 대기" }),
        el("span", { class: "rv-sub", text: t.waitingFor || "대기 대상 미입력" })));
      acts.append(btn("완료 처리", () => setStatus(i, t, "done", "완료 처리함"), true),
        btn("진행중으로 변경", () => setStatus(i, t, "doing", "진행중으로 변경함")),
        btn("그대로 이월", () => mark(i, "그대로 이월")));
      break;
    }
  }
  if (doneLabel) acts.replaceChildren(el("span", { class: "badge bo", text: "처리됨 · " + doneLabel }));
  row.append(name, body, acts);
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
  if (!nd) { toast("날짜를 YYYY-MM-DD 형식으로 입력하세요 (예: 20261002)"); return; }
  if (nd === t.dueDate) { toast("마감일이 그대로입니다"); return; }
  app.setDue(t, nd);
  mark(i, `마감 ${md(nd)}로 변경함`);
}

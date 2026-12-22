// 구분별 목록·완료 화면 (CLAUDE.md 7.3)
// 프로젝트 / 반복 업무 / 주간 업무 / 회의·연수 메모: 전체 목록(완료·중단 포함), 상태 필터, 편집, 삭제
// 완료: 완료·중단된 업무를 완료일 최신순으로, 구분·기간 필터, [완료 취소]
import { app } from "./app.js?v=79";
import { el, icon, toast } from "./dom.js?v=79";
import { illust } from "./illust.js?v=79";
import { md, weekIdOf } from "../core/dates.js?v=79";
import { dueSortKey, dueText, timeMin } from "../core/due.js?v=79";
import { sortByOrder, dueStatus, latestPriorEntry } from "../core/rules.js?v=79";
import * as A from "../core/actions.js?v=79";
import { closedTasks, closedDate, isClosed, statusFilter, quickRange } from "../core/lists.js?v=79";
import { dayLabel, autoNoteTitle } from "../core/notes.js?v=79";
import { isOn, noteKinds, noteKindsShown, noteKindTag, noteSectionName } from "../core/modules.js?v=79";
import { projectOf } from "../core/projects.js?v=79";

export const LIST_VIEWS = {
  projects: { type: "project", title: "프로젝트", icon: "i-fold", add: "+ 프로젝트 추가",
    filters: [["open", "미완료"], ["hold", "보류"], ["closed", "완료"], ["all", "전체"]], def: "open" },
  recurring: { type: "recurring", title: "반복 업무", icon: "i-rep", add: "+ 반복 업무 추가",
    filters: [["open", "활성"], ["closed", "중단"], ["all", "전체"]], def: "open" },
  adhoc: { type: "adhoc", title: "주간 업무", icon: "i-cbx", add: "+ 주간 업무 추가",
    filters: [["open", "미완료"], ["waiting", "회신 대기"], ["closed", "완료"], ["all", "전체"]], def: "open" },
  notes: { title: "회의·연수 메모", icon: "i-doc", filters: [["all", "전체"], ["meeting", "회의"], ["training", "연수"], ["etc", "기타"]], def: "all" },
  done: { title: "완료", icon: "i-cir" },
};
const KIND_FILTERS = [["all", "전체"], ["project", "프로젝트"], ["recurring", "반복 업무"], ["adhoc", "주간 업무"]];
const PERIODS = [["month", "이번 달"], ["3m", "최근 3개월"], ["year", "올해"], ["all", "전체"]];
const HL = { green: ["정상", "bo"], yellow: ["주의", "bc"], red: ["지연", "bs"] };

function lf(view) {
  const s = app.state;
  s.listFilter = s.listFilter || {};
  if (!s.listFilter[view]) s.listFilter[view] = view === "done" ? { kind: "all", period: "month" } : { status: LIST_VIEWS[view].def };
  return s.listFilter[view];
}

function segs(options, value, onPick, label) {
  const box = el("div", { class: "segs", attrs: { role: "radiogroup", "aria-label": label } });
  options.forEach(([v, l]) => box.append(el("button", { class: "seg" + (v === value ? " on" : ""), text: l,
    attrs: { type: "button", role: "radio", "aria-checked": String(v === value) }, on: { click: () => onPick(v) } })));
  return box;
}

export function pageHead(title, sub, ...tools) {
  return el("div", { class: "hd" },
    el("button", { class: "tb sq menu-btn", attrs: { "aria-label": "메뉴", type: "button" }, on: { click: () => app.openNav() } }, icon("i-menu")),
    el("div", { class: "ttl" }, el("h1", { text: title }), sub ? el("span", { class: "range", text: sub }) : null),
    el("div", { class: "tools" },
      ...tools,
      el("button", { class: "tb", text: "이번 주로 돌아가기", attrs: { type: "button" }, on: { click: () => app.gotoThisWeek() } })));
}

export function renderList(view) {
  if (view === "done") return renderDone();
  if (view === "notes") return renderNoteList();
  return renderTaskList(view);
}

// ── 업무 목록 ──
function renderTaskList(view) {
  const { state } = app;
  const cfg = LIST_VIEWS[view];
  const f = lf(view);
  const all = state.data.tasks.filter((t) => !t.deleted && t.type === cfg.type);
  const list = sortList(all.filter((t) => statusFilter(t, f.status)), cfg.type);

  const sec = el("section", { class: "card listcard", attrs: { "data-kind": cfg.type } },
    el("div", { class: "st" }, icon(cfg.icon), el("h2", { text: `${list.length}건` })));
  if (!list.length) sec.append(el("div", { class: "empty", text: emptyText(cfg.type, f.status) }));
  list.forEach((t) => sec.append(state.editingId === t.id ? app.buildForm(cfg.type, t, () => { state.editingId = null; app.render(); }) : taskRow(t)));

  return el("div", { class: "listpage" },
    el("div", { class: "hd-wrap" }, pageHead(cfg.title, `전체 ${all.length}건 · 완료·중단 포함`),
      app.addBar(cfg.type)), // 추가는 주간 화면과 같은 입력줄 하나(PC에선 제목과 함께 위에 고정)
    el("div", { class: "filters" }, segs(cfg.filters, f.status, (v) => { f.status = v; app.render(); }, "상태")),
    sec);
}

function emptyText(type, status) {
  if (status === "closed") return type === "recurring" ? "중단한 반복 업무가 없습니다." : "완료한 업무가 없습니다.";
  if (status === "waiting") return "회신을 기다리는 업무가 없습니다.";
  if (status === "hold") return "보류 중인 프로젝트가 없습니다.";
  return { project: "등록된 프로젝트가 없습니다. 위 입력줄에서 추가하세요.", recurring: "등록된 반복 업무가 없습니다. 위 입력줄에서 추가하세요.",
    adhoc: "등록된 주간 업무가 없습니다. 위 입력줄에서 추가하세요." }[type];
}

function sortList(list, type) {
  const open = list.filter((t) => !isClosed(t));
  const closed = list.filter(isClosed).sort((a, b) => ((closedDate(a) || "") < (closedDate(b) || "") ? 1 : -1));
  const sortedOpen = type === "adhoc"
    ? open.slice().sort((a, b) => (dueSortKey(a) < dueSortKey(b) ? -1 : dueSortKey(a) > dueSortKey(b) ? 1 : (a.createdAt < b.createdAt ? -1 : 1)))
    : sortByOrder(open.filter((t) => t.status !== "hold")).concat(sortByOrder(open.filter((t) => t.status === "hold")));
  return sortedOpen.concat(closed);
}


const STATUS = {
  project: { active: ["진행중", "bb"], hold: ["보류", "bn"], done: ["완료", "bd"] },
  recurring: { active: ["활성", "bb"], stopped: ["중단", "bn"] },
};
function statusBadgeOf(t) {
  if (t.type === "adhoc") return app.statusBadge(t);
  const [l, c] = (STATUS[t.type] || {})[t.status] || ["", "bn"];
  return el("span", { class: "badge " + c, text: l });
}

function lastHealth(t) {
  const { state } = app;
  const p = latestPriorEntry(state.data.entries, state.data.weeks, t.id, "9999-12-31", (e) => e.health);
  return p && HL[p.entry.health] ? p.entry.health : null;
}

function taskRow(t) {
  const { state } = app;
  const closed = isClosed(t);
  const meta = el("div", { class: "lmeta" });
  const add = (...kids) => { if (meta.childNodes.length) meta.append(el("span", { class: "dotsep", text: "·" })); meta.append(...kids); };
  if (t.type === "project") {
    if (t.targetDate) {
      const s = dueStatus(t.targetDate, state.today, { done: closed });
      add(el("span", { text: "목표 " + md(t.targetDate) }), s ? el("span", { class: s.tone === "seal" ? "txt-seal" : s.tone === "caution" ? "txt-ct" : "", text: " " + s.label }) : "");
    }
    const h = t.status === "active" && lastHealth(t);
    if (h) add(el("span", { class: "badge nb " + HL[h][1], text: HL[h][0] }));
  } else if (t.type === "recurring") {
    add(el("span", { text: app.cycleLabel(t) }));
    add(el("span", { text: "시작 " + md(t.startDate) }));
    const pr = projectOf(app.state.data, t);
    if (pr) add(el("span", { class: "lproj", text: pr.title }));
  } else {
    if (t.department) add(el("span", { class: "ldept", text: t.department }));
    const pr = projectOf(app.state.data, t);
    if (pr) add(el("span", { class: "lproj", text: pr.title }));
    add(...app.dueEls(t.dueDate, t.status === "done", t.dueTime));
    if (t.status === "waiting" && t.waitingFor) add(el("span", { text: "대기: " + t.waitingFor }));
  }
  add(el("span", { text: "등록 " + app.shortWeek(t.createdWeek || weekIdOf((t.createdAt || state.today).slice(0, 10))) }));
  if (closedDate(t)) add(el("span", { text: (t.status === "stopped" ? "중단 " : "완료 ") + md(closedDate(t)) }));

  const title = el("button", { class: "ltitle", attrs: { type: "button", title: t.type === "project" ? "이력 보기" : "주간 화면에서 보기" },
    on: { click: () => (t.type === "project" ? app.openHistory(t) : app.focusTask(t)) } },
    app.struckText(t.title, t.id, t.type === "recurring" ? t.status === "stopped" : t.status === "done"));
  const more = el("button", { class: "b lmore", attrs: { type: "button", "aria-label": `${t.title || "업무"} 메뉴`, "aria-haspopup": "menu" }, on: { click: (e) => rowMenu(e.currentTarget, t) } }, icon("i-dots"));
  return el("div", { class: "lrow" + (t.status === "hold" ? " hold" : ""), attrs: { "data-tid": t.id } },
    el("div", { class: "lmain" }, title, meta),
    el("div", { class: "lright" }, statusBadgeOf(t), more));
}

function rowMenu(btn, t) {
  const item = (label, fn, cls = "") => el("button", { class: "mi2 " + cls, text: label, attrs: { type: "button" }, on: { click: () => { app.closeMenu(); fn(); } } });
  const menu = el("div", { class: "rowmenu" },
    item("편집", () => app.openEdit(t)),
    t.type === "project" ? item("이력 보기", () => app.openHistory(t)) : null,
    item("주간 화면에서 보기", () => app.focusTask(t)),
    isClosed(t) ? item(t.status === "stopped" ? "중단 취소" : "완료 취소", () => reopen(t)) : null,
    item("삭제", () => app.deleteTask(t), "danger"));
  app.menuAt(btn, menu, 170);
}

function reopen(t) {
  const { state } = app;
  A.setStatus(t, A.openStatus(t), { weekId: state.weekId, today: state.today });
  app.render();
  toast(t.type === "recurring" ? "중단을 취소했습니다" : "완료를 취소했습니다 · 등록한 주차부터 다시 표시됩니다");
}

// ── 완료 화면 ──
function renderDone() {
  const { state } = app;
  const f = lf("done");
  const { from, to } = quickRange(f.period, state.today);
  const kindFilters = KIND_FILTERS.filter(([v]) => v === "all" || isOn(state.data, v)); // 끈 구분은 고르지 않는다(1.18.0)
  if (!kindFilters.some(([v]) => v === f.kind)) f.kind = "all";
  const list = closedTasks(state.data, { kinds: f.kind === "all" ? null : [f.kind], from, to });
  const sec = el("section", { class: "card listcard" },
    el("div", { class: "st" }, icon("i-cir"), el("h2", { text: `${list.length}건` }), el("span", { class: "sm", text: "완료일 최신순" })));
  if (!list.length) sec.append(el("div", { class: "empty empty-ill" }, illust("archive"), el("p", { text: f.period === "all" ? "완료하거나 중단한 업무가 없습니다." : "이 기간에 완료한 업무가 없습니다. 기간을 넓혀 보세요." })));
  let lastDate = null;
  list.forEach((t) => {
    const d = closedDate(t);
    if (d !== lastDate) { sec.append(el("div", { class: "ldate", text: d ? dayLabel(d) : "날짜 없음" })); lastDate = d; }
    sec.append(el("div", { class: "lrow done", attrs: { "data-tid": t.id } },
      el("div", { class: "lmain" },
        el("button", { class: "ltitle", attrs: { type: "button" }, on: { click: () => (t.type === "project" ? app.openHistory(t) : app.focusTask(t)) } },
          el("span", { class: "lkind", text: app.TYPE_KO[t.type] }), app.struckText(t.title, t.id, true)),
        el("div", { class: "lmeta" },
          t.department ? el("span", { class: "ldept", text: t.department }) : null,
          el("span", { text: `등록 ${app.shortWeek(t.createdWeek || weekIdOf((t.createdAt || state.today).slice(0, 10)))}` }),
          el("span", { class: "dotsep", text: "·" }),
          el("span", { text: `${t.status === "stopped" ? "중단" : "완료"} ${app.shortWeek(t.doneWeek || t.stoppedWeek || weekIdOf(d))}` }))),
      el("div", { class: "lright" },
        el("button", { class: "tb sm", text: t.status === "stopped" ? "중단 취소" : "완료 취소", attrs: { type: "button" }, on: { click: () => reopen(t) } }))));
  });
  return el("div", { class: "listpage" },
    pageHead("완료", "완료·중단한 업무"),
    el("div", { class: "filters" },
      kindFilters.length > 2 ? segs(kindFilters, f.kind, (v) => { f.kind = v; app.render(); }, "구분") : null,
      segs(PERIODS, f.period, (v) => { f.period = v; app.render(); }, "기간")),
    sec);
}

// ── 회의·연수 메모 목록 ──
function renderNoteList() {
  const { state } = app;
  const f = lf("notes");
  const all = Object.values(state.data.notes).filter((n) => n && !n.deleted);
  // 종류 필터는 쓰는 종류만(바꾼 이름으로). 하나만 쓰면 필터 없음(1.18.0)
  const kindFilters = [["all", "전체"], ...noteKinds(state.data).map((k) => [k.value, k.label])];
  if (!noteKindsShown(state.data) || !kindFilters.some(([v]) => v === f.status)) f.status = "all";
  const list = all.filter((n) => f.status === "all" || n.kind === f.status)
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.createdAt < b.createdAt ? 1 : -1)));
  const sec = el("section", { class: "card listcard", attrs: { "data-kind": "note" } },
    el("div", { class: "st" }, icon("i-doc"), el("h2", { text: `${list.length}건` })));
  if (!list.length) sec.append(el("div", { class: "empty empty-ill" }, illust("memo"), el("p", { text: `작성한 메모가 없습니다. 위 입력줄에서 ${noteSectionName(state.data)}를 추가하세요.` })));
  let lastWeek = null;
  list.forEach((n) => {
    if (n.weekId !== lastWeek) { sec.append(el("div", { class: "ldate", text: app.fullWeek(n.weekId) })); lastWeek = n.weekId; }
    const rel = (n.relatedTaskIds || []).filter((id) => state.data.tasks.some((t) => t.id === id && !t.deleted && isOn(state.data, t.type))).length;
    const fol = state.data.tasks.filter((t) => !t.deleted && t.sourceNoteId === n.id).length;
    const first = (n.body || "").split("\n").map((l) => l.replace(/^\s*-\s+/, "")).find((l) => l.trim()) || "";
    sec.append(el("div", { class: "lrow note", attrs: { "data-nid": n.id, tabindex: "0", role: "button" },
      on: { click: (e) => { if (!e.target.closest(".lmore")) app.openNoteEditor(n); }, keydown: (e) => { if (e.key === "Enter" && e.target === e.currentTarget) app.openNoteEditor(n); } } },
      el("div", { class: "lmain" },
        el("div", { class: "ltitle as-text" }, el("span", { class: "lkind", text: `${dayLabel(n.date)} ${noteKindTag(state.data, n.kind)}`.trim() }), el("span", { text: n.title || autoNoteTitle(n, state.data.settings) })),
        first ? el("div", { class: "lmeta lfirst", text: first }) : null),
      el("div", { class: "lright" },
        el("span", { class: "lcount", text: [rel ? `관련 업무 ${rel}` : "", fol ? `후속 업무 ${fol}` : ""].filter(Boolean).join(" · ") }),
        el("button", { class: "b lmore", attrs: { type: "button", "aria-label": `${n.title || autoNoteTitle(n, state.data.settings)} 메뉴`, "aria-haspopup": "menu" }, on: { click: (e) => {
          e.stopPropagation();
          const menu = el("div", { class: "rowmenu" },
            el("button", { class: "mi2", text: "열기", attrs: { type: "button" }, on: { click: () => { app.closeMenu(); app.openNoteEditor(n); } } }),
            el("button", { class: "mi2 danger", text: "삭제", attrs: { type: "button" }, on: { click: () => { app.closeMenu(); app.deleteTask(n); } } }));
          app.menuAt(e.currentTarget, menu, 150);
        } } }, icon("i-dots")))));
  });
  return el("div", { class: "listpage" },
    el("div", { class: "hd-wrap" }, pageHead(noteSectionName(state.data), `전체 ${all.length}건`), app.addBar("note")),
    noteKindsShown(state.data) ? el("div", { class: "filters" }, segs(kindFilters, f.status, (v) => { f.status = v; app.render(); }, "종류")) : null,
    sec);
}

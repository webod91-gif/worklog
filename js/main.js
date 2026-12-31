// WorkLog(주간 업무 일지) — 화면 렌더와 조작. 저장·동기화는 controller.js가 맡는다.
import { SAMPLE_DATA } from "./sample-data.js?v=95";
import {
  weekLabel, weekDaysMonToFri, md, weekdayKey, todayStr, addWeeks, addDays, weekIdOf, thursdayInfo, toDate, fmt, diffDays,
  dayWord,
} from "./core/dates.js?v=95";
import {
  isVisible, dueStatus, isStruck, weekOrdinal, latestPriorEntry, entryKey, deferralCount, originalDue,
  sortByOrder, orderKey, missedPrev, nextCycleWeek,
} from "./core/rules.js?v=95";
import { search } from "./core/search.js?v=95";
import { NOTE_KIND, noteDateOptions } from "./core/notes.js?v=95";
import { buildReport, REPORT_SCOPES } from "./core/report.js?v=95";
import { snapshotInfo, SNAPSHOT_REASONS } from "./core/backup.js?v=95";
import { el, icon, dialog, toast } from "./ui/dom.js?v=95";
import { illust } from "./ui/illust.js?v=95";
import * as C from "./controller.js?v=95";
import { app } from "./ui/app.js?v=95";
import { renderReview, startNewWeek } from "./ui/review.js?v=95";
import { openNoteEditor as openNoteEditorRaw, refreshNoteEditor, noteEditorCanApply, noteEditorRemote, noteEditorOpen, closeNoteEditor } from "./ui/note-editor.js?v=95";
import { openHistory } from "./ui/history.js?v=95";
import { renderList, LIST_VIEWS, pageHead } from "./ui/lists.js?v=95";
import { renderSearch } from "./ui/search-view.js?v=95";
import { openCalendar, deleteWeek } from "./ui/weeks.js?v=95";
import { addWeek, canDeleteWeek } from "./core/weeks.js?v=95";
import { openLinkPicker } from "./ui/link-picker.js?v=95";
import { openGuide } from "./ui/guide.js?v=95";
import { CHANGELOG, APP_VERSION } from "./changelog.js?v=95";
import { openPanel, closePanel, fillPanel, panelOpen, expandPanel } from "./ui/panel.js?v=95";
import { renderReportView } from "./ui/report-view.js?v=95";
import { managerLine, openTidy, renderTidy, managerTick, managerSettingsCard, leaveSettingsCard, tidyUndone } from "./ui/manager-view.js?v=95";
import { readLeaves, leaveOn } from "./core/leave.js?v=95";
import { todayAgenda, carriedRecurring } from "./core/today.js?v=95";
import * as A from "./core/actions.js?v=95";
import { normDate as normDateCore } from "./core/dates.js?v=95";
import { dueSortKey, dueText, timeOptions, timeMin } from "./core/due.js?v=95";
import { CHANNEL, lsKey } from "./config.js?v=95";
import { isOn, noteKinds, noteKindsShown, noteKindTag, noteFallbackName } from "./core/modules.js?v=95";
import { modulesSettingsCard } from "./ui/modules-view.js?v=95";
import { projectOf, projectChoices, linkedTasks, linkedSummary } from "./core/projects.js?v=95";

const DAYS = ["mon", "tue", "wed", "thu", "fri"];
const DAY_KO = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금" };

// ── 상태 ──
const state = {
  data: null,
  today: todayStr(),
  weekId: null,
  view: "week", // week | settings | start | review | search | projects | recurring | adhoc | notes | done
  filter: { project: null, adhoc: null }, // 섹션 제목 요약을 눌러 거는 필터 (7.2)
  flashId: null, // 검색 결과에서 이동한 업무 — 잠시 강조
  flashScroll: true, // false: 강조만 하고 화면은 옮기지 않는다(입력줄에서 추가한 직후)
  animateTaskId: null, // 방금 완료 처리해 취소선 애니메이션을 줄 업무 id (1회성)
  unstrikeTaskId: null, // 방금 미완료로 되돌려 취소선을 거둘 업무 id (1회성)
  detailBack: null, // 메모에서 연 상세면 돌아갈 메모 { noteId, full, top }
  detailId: null, // 상세 패널(PC 오른쪽 / 아이폰 하단 시트)에 열린 업무 id
  detailEdit: false, // 상세 패널이 편집 화면인지
  editingId: null, // (목록 화면) 그 자리 편집 중인 업무 id — 지금은 쓰지 않는다
  focusId: null, // 키보드 j/k 로 선택된 업무 id
  recentDone: { weekId: null, ids: new Set() }, // 이 주차에서 방금 완료한 주간 업무 — 이번에는 아래로 내리지 않는다
};
function cancelEdit() { state.editingId = null; render(); }
function shortWeek(weekId) { const { month, nth } = thursdayInfo(weekId); return `${month}월 ${nth}주차`; }

// 취소선 클래스: 완료 항목에만 "strike", 방금 완료한 항목에만 "anim" 추가
function strikeClass(taskId, isDone) {
  if (!isDone) return state.unstrikeTaskId === taskId ? "unstrike" : ""; // 방금 되돌린 항목: 선을 거둬들인다
  return "strike" + (state.animateTaskId === taskId ? " anim" : "");
}
// 취소선이 텍스트 끝까지만 그어지도록 제목을 inline 스팬으로 감싼다.
function struckText(text, taskId, isDone) {
  return el("span", { class: strikeClass(taskId, isDone), text });
}

// DOM 헬퍼(el·icon)는 ui/dom.js — 항상 textContent, innerHTML 금지
const getEntry = (taskId) => {
  const e = state.data.entries[entryKey(taskId, state.weekId)];
  return e && !e.deleted ? e : undefined;
};
// 끈 구분(쓰는 기능, 1.18.0)은 빈 목록 — 섹션·날짜 줄 점·빈 주 판정이 모두 이것을 본다
const visibleTasks = (type) => !isOn(state.data, type) ? [] :
  sortByOrder(state.data.tasks.filter((t) => t.type === type && isVisible(t, state.weekId)));
// 목록 화면 → 그 기능. 끈 기능의 화면은 열지 않는다
const VIEW_MODULE = { projects: "project", recurring: "recurring", notes: "note", report: "report" };

// ── 신호등 ──
const HEALTH = { green: ["정상", "bo"], yellow: ["주의", "bc"], red: ["지연", "bs"] };
/** 이번 주 신호등. 비어 있으면 직전 주차 값을 흐리게 이어 쓴다(4.1). → { val, carried } */
function effHealth(task) {
  if (task.status !== "active") return { val: null, carried: false }; // 신호등은 진행중일 때만 (4.1)
  const e = getEntry(task.id);
  let val = e && e.health, carried = false;
  if (!val) {
    const prior = latestPriorEntry(state.data.entries, state.data.weeks, task.id, state.weekId, (x) => x.health);
    if (prior) { val = prior.entry.health; carried = true; }
  }
  return { val: HEALTH[val] ? val : null, carried };
}
function healthBadge(task) {
  const { val, carried } = effHealth(task);
  if (!val) return null;
  const [label, cls] = HEALTH[val];
  return el("span", { class: "badge " + cls + (carried ? " faint" : "") }, label);
}

/** 행 오른쪽 신호등 = 누르면 고르기(진행중 프로젝트만). 비워 두면 지난주 값이 흐리게 이어진다(4.1). */
function healthPicker(task) {
  if (task.status !== "active") return healthBadge(task);
  const cur = (getEntry(task.id) || {}).health || null;
  const { val, carried } = effHealth(task);
  const [label, cls] = val ? HEALTH[val] : ["신호등", "bn"];
  const b = el("button", { class: "badge stpick " + cls + (carried ? " faint" : "") + (val ? "" : " empty"),
    attrs: { type: "button", "aria-haspopup": "menu", "aria-label": `신호등: ${val ? label : "없음"}${carried ? "(지난주 값)" : ""}. 바꾸기` } },
    el("span", { text: label }), icon("i-down", "stdn"));
  b.addEventListener("click", async (e) => {
    e.stopPropagation();
    const items = [["green", "o"], ["yellow", "c"], ["red", "s"]].map(([value, tone]) => ({ value, label: HEALTH[value][0], tone }));
    items.push({ value: "none", label: carried || !cur ? "지난주 값 따르기" : "지우기" });
    const v = await pickMenu(b, items, cur || "none", { width: 170, label: "이번 주 신호등" });
    if (!v) return;
    const nv = v === "none" ? null : v;
    if (nv === cur) return;
    A.setEntry(state.data, task.id, state.weekId, { health: nv });
    render();
  });
  return b;
}

// ── 마감 표시 ──
// 지금 시각(자정부터 분) — 마감 시간이 지났는지 볼 때(v4.14)
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
function dueEls(dueDate, done, dueTime = null) {
  const st = dueStatus(dueDate, state.today, { done, dueTime, now: nowMin() });
  const box = el("span", { class: "due" + (st ? " " + st.tone : " muted") }, icon("i-cal"));
  if (!dueDate) { box.append("마감 미정"); return [box]; }
  box.append(dueText(dueDate, dueTime));
  if (!st) return [box]; // 완료
  if (st.display === "text") { box.append(" · " + st.label); return [box]; }
  // badge 종류(오늘/내일/월요일 마감)
  const badgeCls = st.tone === "seal" ? "bs" : "bc";
  return [box, el("span", { class: "badge nb " + badgeCls }, st.label)];
}

// ── 렌더: 헤더 + 날짜 줄 ──
function renderHeader() {
  const idx = state.data.weeks.indexOf(state.weekId);
  const prevBtn = el("button", { class: "ch", attrs: { "aria-label": "이전 주" },
    on: { click: () => { if (idx > 0) { state.weekId = state.data.weeks[idx - 1]; render(); } } } }, "‹");
  const nextBtn = el("button", { class: "ch", attrs: { "aria-label": "다음 주" },
    on: { click: () => { if (idx < state.data.weeks.length - 1) { state.weekId = state.data.weeks[idx + 1]; render(); } } } }, "›");
  prevBtn.disabled = idx <= 0;
  nextBtn.disabled = idx >= state.data.weeks.length - 1;
  // 마지막 주차를 보고 있고 다음 주차가 이미 시작됐으면 › 자리에 [+ 새 주차] (5.2 — 점검을 거쳐 만든다)
  const tw = weekIdOf(state.today);
  const nextNew = nextWeekToCreate();
  const newBtn = nextBtn.disabled && nextNew <= tw
    ? el("button", { class: "newwk", attrs: { type: "button", title: `${shortWeek(nextNew)} 만들기` }, on: { click: () => startNewWeek(nextNew) } }, icon("i-plus"), el("span", { text: "새 주차" }))
    : null;
  const backToNow = state.weekId !== tw && state.data.weeks.includes(tw)
    ? el("button", { class: "tonow", attrs: { type: "button" }, text: "이번 주로", on: { click: () => gotoThisWeek() } })
    : null;

  const [, range] = /\((.+)\)/.exec(weekLabel(state.weekId)) || [];
  // 상단 바 배열 규칙:
  //  왼쪽 = [☰(사이드바가 없을 때)] 주차 제목 / 기간·동기화 상태
  //  오른쪽 = 검색. 추가(업무·메모)는 날짜 줄 아래 입력줄 하나에서 한다
  //  주차 이동은 두 가지: 날짜 줄 ‹ ›, 주차 제목 → 달력
  const head = el("div", { class: "hd" },
    el("button", { class: "tb sq menu-btn", attrs: { "aria-label": "메뉴", "aria-expanded": "false" }, on: { click: () => openNav() } }, icon("i-menu")),
    el("div", { class: "ttl" },
      el("h1", {}, el("button", { class: "wkbtn", attrs: { type: "button", "aria-haspopup": "dialog", title: "달력에서 주차 고르기" }, on: { click: (e) => openCalendar(e.currentTarget) } },
        el("span", { class: "wk-full", text: weekLabel(state.weekId).split(" (")[0] }),
        el("span", { class: "wk-short", text: shortWeek(state.weekId) }),
        icon("i-down", "wk-chev"))),
      el("div", { class: "subline" }, el("span", { class: "range", text: range || "" }), backToNow, syncPill())),
    el("div", { class: "tools" },
      headerSearch(),
      el("button", { class: "tb sq m-tool", attrs: { "aria-label": "검색" }, on: { click: () => openSearch("") } }, icon("i-srch")),
    ));

  const days = el("div", { class: "days" }, prevBtn);
  const dates = weekDaysMonToFri(state.weekId);
  dates.forEach((dateStr, i) => {
    const isToday = dateStr === state.today;
    const d = el("div", { class: "d" + (isToday ? " today" : "") },
      el("b", { text: DAY_KO[DAYS[i]] }),
      el("span", { text: md(dateStr) }));
    d.append(dateDot(dateStr, isToday));
    days.append(d);
  });
  days.append(newBtn || nextBtn);
  // 감싸는 칸은 display:contents — 상단 바(.hd)가 이 칸이 아니라 본문 전체 높이에서 붙어 있게(sticky) 한다
  // hd-wrap: PC·아이패드 가로에서 주차 제목·날짜 줄·입력줄을 한 덩어리로 위에 고정한다(v4.10). 폰에선 상단 바만 붙는다.
  return el("div", { class: "hd-wrap" }, head, el("div", { class: "band" }, days), addBar());
}

// 상단 검색창: Enter로 검색 화면(6장)을 연다. ⌘K는 빠른 실행.
function headerSearch() {
  const input = el("input", { class: "hsq", attrs: { type: "search", placeholder: "검색", "aria-label": "업무, 프로젝트, 메모 검색", enterkeyhint: "search", autocomplete: "off" } });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); openSearch(input.value.trim()); }
    if (e.key === "Escape") input.blur();
  });
  return el("label", { class: "tb search d-tool" }, icon("i-srch"), input);
}

// 날짜 줄 상태 점 (매일 반복업무 기준)
function dateDot(dateStr, isToday) {
  // 휴가일(18.12): 점 대신 작은 '휴가'·'반차' 글자. 빨간 점을 띄우지 않는다
  const lv = leaveOn(readLeaves(state.data.settings), dateStr);
  if (lv) {
    const label = lv.kind === "full" ? "휴가" : "반차";
    return el("i", { class: "pt lv", text: label, attrs: { title: [lv.kind === "full" ? "휴가" : lv.kind === "am" ? "오전 반차" : "오후 반차", lv.memo].filter(Boolean).join(" · ") } });
  }
  const dailies = visibleTasks("recurring").filter((t) => t.cycle === "daily");
  const dk = weekdayKey(dateStr);
  if (dailies.length === 0) return el("i", { class: "pt no" });
  const done = dailies.filter((t) => { const e = getEntry(t.id); return e && e.checks && e.checks[dk]; }).length;
  const future = dateStr > state.today;
  if (future) {
    const dueHere = visibleTasks("adhoc").some((t) => t.status !== "done" && t.dueDate === dateStr);
    return el("i", { class: "pt " + (dueHere ? "gray" : "no") });
  }
  let cls;
  if (isToday) cls = done === dailies.length ? "g" : "gray";
  else cls = done === dailies.length ? "g" : done > 0 ? "a" : "r";
  return el("i", { class: "pt " + cls });
}

// ── 읽기 모드 텍스트 ──
// "- "로 시작한 줄만 점(•) 목록으로 보이고, 나머지 줄은 쓴 그대로 둔다(v4.6). 저장되는 원문은 바꾸지 않는다.
function readList(text, placeholder) {
  if (!text || !text.trim()) return el("div", { class: "ph", text: placeholder });
  const ul = el("ul");
  text.split("\n").forEach((line) => {
    const m = line.match(/^\s*-\s+/);
    ul.append(el("li", { class: m ? "" : "pl", text: (m ? line.slice(m[0].length) : line) || " " }));
  });
  return ul;
}

// ── 인라인 편집 (7.6) + 자동 늘어남 + [크게 보기] (7.7) ──
const MAX_LINES = 8;
function autoGrow(ta) {
  ta.style.height = "auto";
  const cs = getComputedStyle(ta);
  const lh = parseFloat(cs.lineHeight) || 22;
  const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const max = lh * MAX_LINES + padV + 2;
  const full = ta.scrollHeight;
  ta.style.height = Math.min(full, max) + "px";
  ta.style.overflowY = full > max ? "auto" : "hidden";
  return full > max; // 8줄 초과 여부
}
// "- " 목록 줄에서 Enter 시 다음 줄에 "- " 이어짐, 빈 "- "에서 Enter 시 목록 종료 (4.5/7.6)
function handleListEnter(ev, ta) {
  if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing) return;
  const { value, selectionStart: pos } = ta;
  const lineStart = value.lastIndexOf("\n", pos - 1) + 1;
  const curLine = value.slice(lineStart, pos);
  const m = /^(-\s+)/.exec(curLine);
  if (!m) return;
  ev.preventDefault();
  if (curLine.trim() === "-") { // 빈 목록 줄 → 목록 종료
    ta.value = value.slice(0, lineStart) + value.slice(pos);
    ta.setSelectionRange(lineStart, lineStart);
  } else {
    const ins = "\n" + m[1];
    ta.value = value.slice(0, pos) + ins + value.slice(pos);
    const np = pos + ins.length;
    ta.setSelectionRange(np, np);
  }
  autoGrow(ta);
}
function openBigEdit(label, get, set) {
  const ta = el("textarea", { class: "big-ta" });
  ta.value = get() || "";
  ta.addEventListener("keydown", (ev) => handleListEnter(ev, ta));
  const back = el("div", { class: "modal-back", on: { click: (e) => { if (e.target === back) close(); } } });
  const panel = el("div", { class: "modal" },
    el("div", { class: "mhd" }, el("h3", { text: label }),
      el("button", { class: "link close", text: "닫기", on: { click: () => close() } })),
    ta);
  function close() { set(ta.value); back.remove(); document.removeEventListener("keydown", onEsc); render(); }
  function onEsc(e) { if (e.key === "Escape") close(); }
  document.addEventListener("keydown", onEsc);
  back.append(panel);
  document.body.append(back);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}
// get/set: 값 읽기/쓰기. label: [크게 보기] 제목. placeholder: 빈 값 안내.
function makeEditable({ get, set, placeholder, label, boxed }) {
  const wrap = el("div", { class: "editable" + (boxed ? " boxed" : ""), attrs: { tabindex: "0", role: "textbox", "aria-label": label || placeholder } });
  function showRead() {
    wrap.textContent = "";
    wrap.classList.remove("editing");
    wrap.setAttribute("tabindex", "0");
    const val = get();
    wrap.append(val && val.trim() ? readList(val) : el("div", { class: "ph", text: placeholder }));
  }
  function showEdit() {
    wrap.textContent = "";
    wrap.classList.add("editing");
    wrap.removeAttribute("tabindex");
    const ta = el("textarea", { class: "edit-ta" });
    ta.value = get() || "";
    const big = el("div", { class: "biglink", attrs: { hidden: "" } },
      el("button", { text: "크게 보기", on: { mousedown: (e) => { e.preventDefault(); ta._skipBlur = true; set(ta.value); openBigEdit(label || placeholder, get, set); } } }));
    const refresh = () => { big.hidden = !autoGrow(ta); };
    ta.addEventListener("input", () => { autoGrow(ta); big.hidden = !autoGrow(ta); });
    ta.addEventListener("keydown", (ev) => handleListEnter(ev, ta));
    ta.addEventListener("blur", () => {
      if (ta._skipBlur) { ta._skipBlur = false; return; }
      set(ta.value); showRead(); changed();
      if (wrap.closest(".dpan")) refreshList(); // 상세 패널에서 고친 내용을 목록 미리보기에도 바로 반영
    });
    wrap.append(ta, big);
    autoGrow(ta); refresh();
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  wrap.addEventListener("click", (ev) => { ev.stopPropagation(); if (!wrap.classList.contains("editing")) showEdit(); });
  wrap.addEventListener("keydown", (ev) => {
    if (!wrap.classList.contains("editing") && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); ev.stopPropagation(); showEdit(); }
  });
  showRead();
  return wrap;
}
function entryField(taskId, field) {
  return {
    get: () => (getEntry(taskId) || {})[field] || "",
    set: (v) => { A.setEntry(state.data, taskId, state.weekId, { [field]: v }); },
  };
}

// ── 섹션: 프로젝트 ──
const PROJECT_FILTERS = {
  active: (t) => t.status === "active",
  yellow: (t) => effHealth(t).val === "yellow",
  red: (t) => effHealth(t).val === "red",
};
// ── 행 배열 규칙 (데스크톱·모바일 공통) ──
// 한 행 = [완료 칸 32] [본문: 제목 / 보조 줄 / 회색 미리보기] [반복 체크] [날짜] [상태] [⌄ ⋯]
//  · 제목은 섹션 제목 글자와 같은 세로선에서 시작한다. 완료 칸이 없는 행(반복·메모)도 자리는 비워 둔다.
//  · 날짜·상태처럼 행마다 반복되는 값은 오른쪽 고정 칸에 둔다. 좁은 화면에서는 날짜가 보조 줄로 내려가고
//    상태(또는 반복 체크)만 오른쪽에 남는다.
//  · 접힌 행은 제목+보조 줄 두 줄, 미리보기가 있으면 세 줄. 넘치면 말줄임(7.7).
//  · 행을 누르면 아래로 펼쳐지고, 펼친 영역 맨 아래에 그 업무의 동작(편집·메모 연결·삭제)을 모은다.
function taskRow({ kind, id, attr = "data-tid", open = false, cls = "", lead, title, meta = [], preview, x, date, side, trail, xp, onClick }) {
  const row = el("div", { class: `row r-${kind}` + (open ? " open" : "") + (cls ? " " + cls : ""), attrs: { [attr]: id } });
  const metaEls = meta.filter(Boolean);
  row.append(
    el("div", { class: "rl" }, lead || null),
    el("div", { class: "rm" },
      el("div", { class: "rt" }, title),
      metaEls.length ? el("div", { class: "rmeta" }, ...metaEls) : null,
      preview ? el("div", { class: "rpv" }, preview) : null),
    x ? el("div", { class: "rx" }, x) : null,
    el("div", { class: "rd" }, ...(date || [])),
    el("div", { class: "rs" }, ...(side || [])),
    el("div", { class: "ra" }, ...(trail || [])));
  // 기본 append는 null을 "null" 글자로 넣는다 — 빠진 칸은 지운다
  [...row.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); });
  if (onClick) row.addEventListener("click", (ev) => {
    if (ev.target.closest("button,input,select,textarea,label,a,.editable,.grip")) return;
    onClick(ev);
  });
  return row;
}
const mt = (text, cls = "") => (text ? el("span", { class: "mt" + (cls ? " " + cls : ""), text }) : null);
const mOnly = (...kids) => el("span", { class: "m-only" }, ...kids);
const chev = () => icon("i-down", "chev");
/** 회색 미리보기 한 줄: 첫 줄 + 남은 줄 수(7.7). "- " 목록 기호는 뗀다. */
function previewOf(text, prefix = "") {
  const lines = (text || "").split("\n").map((s) => s.replace(/^\s*-\s+/, "").trim()).filter(Boolean);
  if (!lines.length && !prefix) return null;
  const first = [prefix, lines[0]].filter(Boolean).join(" · ");
  return el("span", { class: "pv" }, el("span", { class: "pvt", text: first }),
    lines.length > 1 ? el("span", { class: "pvn", text: `+${lines.length - 1}줄` }) : null);
}
/** 날짜 칸: 1줄 날짜, 2줄 남은 날(3장 마감 표시 규칙). 완료면 날짜만. */
function dateCol(dateStr, done, { prefix = "", empty = "마감 미정", time = null } = {}) {
  if (!dateStr) return [el("span", { class: "rdl muted", text: empty })];
  const st = dueStatus(dateStr, state.today, { done, dueTime: time, now: nowMin() });
  const tone = st ? ({ seal: " seal", caution: " ct" }[st.tone] || "") : "";
  const out = [el("span", { class: "rdl" + tone }, icon("i-cal"), (prefix ? prefix + " " : "") + dueText(dateStr, time))];
  if (st) out.push(st.display === "badge"
    ? el("span", { class: "badge nb " + (st.tone === "seal" ? "bs" : "bc"), text: st.label })
    : el("span", { class: "rdx" + (tone || " muted"), text: st.label }));
  return out;
}
/** 날짜를 누르면 달력이 열려 바로 바꾼다(주간 업무 마감·프로젝트 목표). 날짜와 남은 날은 한 줄. */
function dueButton(task, parts) {
  const isProj = task.type === "project";
  const label = isProj ? "목표일" : "마감일";
  const b = el("button", { class: "duebtn", attrs: { type: "button", "aria-label": `${label} 바꾸기`, title: `${label} 바꾸기` } }, ...parts);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    if (isProj) {
      openDatePicker(b, task.targetDate, (d) => {
        if (!A.setTarget(task, d)) return;
        render();
        toast(d ? `${label}을 ${md(d)}로 바꿨습니다` : `${label}을 지웠습니다`);
      });
      return;
    }
    // 주간 업무: 달력 아래 마감 시간 선택칸(v4.14)
    openDatePicker(b, task.dueDate, (d, t) => {
      if (d === task.dueDate && (t || null) === (task.dueTime || null)) return;
      setDue(task, d, t);
      render();
      toast(d ? `${label}을 ${dueText(d, task.dueTime)}로 바꿨습니다` : `${label}을 지웠습니다`);
    }, { time: task.dueTime || null });
  });
  return b;
}
/** 상세 내용: 내용 + 맨 아래 동작 줄 */
function xpWrap(parts, acts) {
  return el("div", { class: "xp-in" }, ...parts, acts);
}
function xpActions(task, extra = []) {
  const b = (label, fn, c = "") => el("button", { class: "xb" + (c ? " " + c : ""), text: label, attrs: { type: "button" }, on: { click: fn } });
  return el("div", { class: "xp-acts" },
    ...extra.map(([label, fn]) => b(label, fn)),
    b("편집", () => openEdit(task)),
    isOn(state.data, "note") ? b("메모 연결", () => openMemoPicker(task)) : null,
    el("span", { class: "sp" }),
    b("삭제", () => deleteTask(task), "danger"));
}
const fieldBlock = (label, ...kids) => el("div", { class: "fb" }, el("span", { class: "lab", text: label }), ...kids);

// ── 섹션: 프로젝트 ──
function renderProjects() {
  const all = visibleTasks("project");
  const f = PROJECT_FILTERS[state.filter.project];
  const list = f ? all.filter(f) : all;
  const sec = sectionShell("i-fold", "프로젝트", projectSummary(all), "project");
  if (all.length === 0) { sec.append(emptyAdd("이번 주 등록된 프로젝트가 없습니다.", "프로젝트 추가", "project")); return sec; }
  if (list.length === 0) sec.append(el("div", { class: "empty", text: "조건에 맞는 프로젝트가 없습니다." }));

  list.forEach((task) => {
    const e = getEntry(task.id) || {};
    const done = task.status === "done";
    const open = state.detailId === task.id;
    const rc = relatedCount(task);
    const dc = () => [dueButton(task, dateCol(task.targetDate, done, { prefix: "목표", empty: "목표 없음" }))];
    sec.append(taskRow({
      kind: "project", id: task.id, open, cls: task.status === "hold" ? "hold" : "",
      lead: [grip(task), toggle(task, done)],
      title: struckText(task.title, task.id, done),
      meta: [mOnly(...dc()), task.status === "hold" ? mt("보류") : null, ...linkedMeta(task), rc ? mt(`관련 메모 ${rc}`) : null],
      preview: previewOf(e.progress),
      date: dc(), side: [healthPicker(task)], trail: [rowActs(task)],
      onClick: () => openDetail(task.id),
    }));
  });
  return sec;
}
function memoField(task, hint) {
  // 메모는 주차마다 따로 쌓이지 않는 한 칸 — 마지막으로 고친 주차를 아래에 작게 남겨 언제 쓴 내용인지 알 수 있게 한다
  const when = el("div", { class: "memo-when", text: task.memo && task.memoWeek ? `${shortWeek(task.memoWeek)}에 수정` : "" });
  const ed = makeEditable({
    get: () => task.memo || "",
    set: (v) => {
      if (!A.setMemo(task, v, actx())) return;
      when.textContent = v ? `${shortWeek(state.weekId)}에 수정` : "";
    },
    placeholder: hint, label: task.title + " — 메모",
  });
  return el("div", { class: "memo-f" }, ed, when);
}
function projXp(task) {
  const prior = latestPriorEntry(state.data.entries, state.data.weeks, task.id, state.weekId,
    (x) => (x.progress || "").trim() || (x.nextPlan || "").trim());
  const prevCol = el("div", { class: "col prev" },
    el("div", { class: "ch3" }, el("i", { class: "dot" }), "지난주 진행"),
    readList(prior && prior.entry.progress, "지난주 기록 없음"));
  if (prior && prior.entry.nextPlan) prevCol.append(el("div", { class: "plan", text: "당시 계획" }), readList(prior.entry.nextPlan, ""));
  // 아이폰·아이패드 세로: 지난주 내용은 기본 접힘, [지난주 보기]로 연다(7.5)
  const prevToggle = el("button", { class: "prev-tg", attrs: { type: "button", "aria-expanded": "false" } }, "지난주 보기", icon("i-down"));
  prevToggle.addEventListener("click", () => {
    const on = prevCol.classList.toggle("show");
    prevToggle.setAttribute("aria-expanded", String(on));
    prevToggle.firstChild.textContent = on ? "지난주 접기" : "지난주 보기";
  });
  const nowCol = el("div", { class: "col current" },
    el("div", { class: "ch3 now" }, el("i", { class: "dot now" }), "이번 주"),
    makeEditable({ ...entryField(task.id, "progress"), placeholder: "이번 주 진행을 입력하세요", label: task.title + " — 이번 주 진행" }));
  const nextCol = el("div", { class: "col" },
    el("div", { class: "ch3" }, el("i", { class: "dot" }), "다음 주"),
    makeEditable({ ...entryField(task.id, "nextPlan"), placeholder: "다음 주 계획을 입력하세요", label: task.title + " — 다음 주 계획" }));
  // 신호등은 행 오른쪽 배지에서 바로 고른다
  const left = el("div", { class: "xp-col" },
    fieldBlock("업무 메모", memoField(task, "누르면 업무 메모를 입력합니다 (프로젝트가 끝날 때까지 유지)")));
  return xpWrap([prevToggle, el("div", { class: "p3" }, prevCol, nowCol, nextCol), linkedBlock(task), el("div", { class: "xp-grid" }, left, relatedMemoBlock(task))],
    xpActions(task, [["이력 보기", () => openHistory(task)]]));
}
/** 신호등 선택(4.1). 고른 값을 다시 누르면 해제되고, 비어 있으면 직전 주 값이 흐리게 보인다. */
function healthSegs(task) {
  const cur = (getEntry(task.id) || {}).health || null;
  const { val, carried } = effHealth(task);
  const box = el("div", { class: "segs sm hsegs", attrs: { role: "group", "aria-label": "신호등" } });
  Object.entries(HEALTH).forEach(([k, [label]]) => box.append(el("button", {
    class: "seg h-" + k + (cur === k ? " on" : "") + (!cur && carried && val === k ? " carried" : ""),
    text: label, attrs: { type: "button", "aria-pressed": String(cur === k), title: !cur && carried && val === k ? "지난주 값" : "" },
    on: { click: () => { A.setEntry(state.data, task.id, state.weekId, { health: cur === k ? null : k }); render(); } },
  })));
  return box;
}
function projectSummary(list) {
  return summaryChips("project", [
    ["active", "진행", list.filter(PROJECT_FILTERS.active).length],
    ["yellow", "주의", list.filter(PROJECT_FILTERS.yellow).length],
    ["red", "지연", list.filter(PROJECT_FILTERS.red).length, "over"],
  ]);
}
/** 섹션 제목 옆 요약. 0인 항목은 생략하고, 누르면 그 업무만 보이게 거르고 다시 누르면 해제한다(7.2). */
function summaryChips(kind, items) {
  const box = el("span", { class: "sm sumchips" });
  items.filter((it) => it[2] > 0).forEach(([key, label, n, tone], i) => {
    if (i) box.append(el("span", { class: "sep", text: " · " }));
    const on = state.filter[kind] === key;
    box.append(el("button", { class: "sumchip" + (tone ? " " + tone : "") + (on ? " on" : ""), text: `${label} ${n}`,
      attrs: { type: "button", "aria-pressed": String(on), title: on ? "필터 해제" : `${label}만 보기` },
      on: { click: () => { state.filter[kind] = on ? null : key; if (!on) setFolded(kind, false); render(); } } }));
  });
  if (state.filter[kind]) box.append(el("button", { class: "sumclear", text: "모두 보기", attrs: { type: "button" }, on: { click: () => { state.filter[kind] = null; render(); } } }));
  return box.childNodes.length ? box : "";
}
// ── 딸린 업무 (docs/PROJECT-CONCEPT.md ①) ──
/** 요청부서 꼬리표. 비어 있어도 딸린 프로젝트가 있으면 '부서 미정'을 쓰지 않는다 */
function deptTag(task) {
  if (task.department) return mt(task.department, "dept");
  return projectOf(state.data, task) ? null : mt("부서 미정", "dept nodept");
}
/** 딸린 프로젝트 이름(회색, 말줄임) */
function projTag(task) {
  const p = projectOf(state.data, task);
  return p ? el("span", { class: "mt proj", text: p.title, attrs: { title: `프로젝트: ${p.title}` } }) : null;
}
/** 프로젝트 행 보조 줄: 딸린 업무 N · 마감 초과 N(지연색) */
function linkedMeta(project) {
  const { open, overdue } = linkedSummary(state.data, project.id, state.weekId, state.today);
  return [open ? mt(`딸린 업무 ${open}`) : null, overdue ? mt(`마감 초과 ${overdue}`, "seal") : null];
}
/** 프로젝트 상세의 '딸린 업무' 묶음: 이번 주 보이는 업무(미완료 먼저) + 추가 버튼 */
function linkedBlock(project) {
  const { shown, other } = linkedTasks(state.data, project.id, state.weekId);
  const block = fieldBlock("딸린 업무");
  block.classList.add("lnk-fb");
  const list = el("div", { class: "lnk-list" });
  shown.forEach((t) => {
    const done = t.type === "recurring" ? isStruck(t, getEntry(t.id)) : t.status === "done";
    let meta;
    if (t.type === "adhoc") {
      const st = !done && t.dueDate ? dueStatus(t.dueDate, state.today, { dueTime: t.dueTime, now: nowMin() }) : null;
      const due = t.dueDate ? dueText(t.dueDate, t.dueTime) + (st ? " " + st.label : "") : "마감 미정";
      meta = el("span", { class: "lnk-m" + (st && st.tone === "seal" ? " seal" : st && st.tone === "caution" ? " ct" : ""), text: `${(ST[t.status] || [""])[0]} · ${due}` });
    } else meta = el("span", { class: "lnk-m", text: cycleLabel(t) });
    list.append(el("button", { class: "lnk" + (done ? " done" : ""), attrs: { type: "button" }, on: { click: () => openDetail(t.id) } },
      el("span", { class: "lnk-t", text: t.title }), meta));
  });
  if (!shown.length) list.append(el("div", { class: "ref", text: "이번 주 딸린 업무 없음" }));
  if (other.length) list.append(el("div", { class: "ref", text: `이번 주에 보이지 않는 업무 ${other.length}건(완료·다른 주차)` }));
  const add = (type, label) => el("button", { class: "xb", text: label, attrs: { type: "button" },
    on: { click: () => openFormSheet(type, null, { heading: `딸린 ${FORM_NAME[type]} 추가`, sub: project.title, projectId: project.id }) } });
  block.append(list, el("div", { class: "lnk-add" }, add("adhoc", "+ 주간 업무"), add("recurring", "+ 반복 업무")));
  return block;
}
/** 상세의 '프로젝트: 이름' — 누르면 그 프로젝트 상세 */
function projLink(task) {
  const p = projectOf(state.data, task);
  return p ? el("button", { class: "link dp-proj", attrs: { type: "button" }, text: `프로젝트 · ${p.title}`, on: { click: () => openDetail(p.id) } }) : null;
}
function relatedCount(task) {
  if (!isOn(state.data, "note")) return 0; // 메모를 끄면 '관련 메모 N'을 보이지 않는다(연결은 그대로 둔다)
  return Object.values(state.data.notes).filter((n) => !n.deleted && (n.relatedTaskIds || []).includes(task.id)).length;
}

// ── 섹션: 반복업무 ──
function renderRecurring() {
  const list = visibleTasks("recurring");
  const doneCnt = list.filter((t) => isStruck(t, getEntry(t.id))).length;
  const sec = sectionShell("i-rep", "반복 업무", list.length ? `이번 주 ${doneCnt}/${list.length}` : "", "recurring");
  const off = offWeekRecurring();
  if (list.length === 0) {
    sec.append(off.length ? el("div", { class: "empty", text: "이번 주 해당하는 반복 업무가 없습니다." }) : emptyAdd("이번 주 해당하는 반복 업무가 없습니다.", "반복 업무 추가", "recurring"));
    appendOffWeek(sec, off);
    return sec;
  }

  const dates = weekDaysMonToFri(state.weekId);
  const dayHead = el("div", { class: "days5" });
  dates.forEach((dt, i) => dayHead.append(el("span", { class: "c" + (dt === state.today ? " tcol" : "") },
    el("b", { text: DAY_KO[DAYS[i]] }), el("small", { text: md(dt) }))));
  const anyDaily = list.some((t) => t.cycle === "daily");
  sec.append(el("div", { class: "row rh r-recurring" + (anyDaily ? "" : " no-daily"), attrs: { "aria-hidden": "true" } },
    el("div", { class: "rl" }), el("div", { class: "rm" }, el("span", { class: "rh-lab", text: "업무" }), el("span", { class: "rh-sum", text: `이번 주 ${doneCnt}/${list.length}` })),
    el("div", { class: "rx" }, dayHead),
    el("div", { class: "rs" }), el("div", { class: "ra" })));

  list.forEach((task) => {
    const e = getEntry(task.id) || {};
    const struck = isStruck(task, e);
    const open = state.detailId === task.id;
    const rc = relatedCount(task);
    const checks = el("div", { class: "days5" });
    dates.forEach((dt, i) => checks.append(el("span", { class: "c" + (dt === state.today ? " tcol" : "") }, dayCheck(task, e, DAYS[i]))));
    // 아이폰·아이패드 세로: 매일이 아닌 주기는 5칸 대신 체크칸 1개(7.5). 누르면 오늘(이번 주가 아니면 정한 요일)로 기록
    const xCell = task.cycle === "daily" ? checks : el("div", { class: "rx-wrap" }, checks, oneCheck(task, e, dates));
    const missed = missedPrev(task, state.data, state.weekId);
    sec.append(taskRow({
      kind: "recurring", id: task.id, open,
      lead: [grip(task)],
      title: struckText(task.title, task.id, struck),
      meta: [mt(cycleLabel(task)), projTag(task), missed ? mOnly(missedBadge(task)) : null, rc ? mt(`관련 메모 ${rc}`) : null,
        e.endDate ? endDateMeta(e.endDate, struck) : null, e.doneDay && e.doneDate ? mt(`${md(e.doneDate)} 수행`) : null],
      preview: previewOf(e.comment),
      x: xCell,
      side: [missed ? missedBadge(task) : null], trail: [rowActs(task)],
      onClick: () => openDetail(task.id),
    }));
  });
  appendOffWeek(sec, off);
  return sec;
}
/**
 * 이번 주 주기에 해당하지 않는 반복 업무(격주·매월의 쉬는 주, 시작일이 다음 주 이후)(1.18.1, 사용자 결정).
 * 등록한 주부터 보이고, 중단한 업무는 빠진다. 다음 차례가 이른 순.
 */
function offWeekRecurring() {
  return state.data.tasks.filter((t) => t.type === "recurring")
    .map((t) => ({ t, next: nextCycleWeek(t, state.weekId) })).filter((x) => x.next)
    .sort((a, b) => (a.next < b.next ? -1 : a.next > b.next ? 1 : orderKey(a.t) - orderKey(b.t)));
}
/** 섹션 맨 아래 흐린 행: 체크칸 없이 '다음 차례 1/26 주'. 이번 주 건수에는 세지 않는다 */
function appendOffWeek(sec, off) {
  if (!off.length) return;
  sec.append(el("div", { class: "off-hd", text: "이번 주 해당 없음" }));
  off.forEach(({ t, next }) => sec.append(taskRow({
    kind: "recurring", id: t.id, open: state.detailId === t.id, cls: "off",
    title: el("span", { class: "tt", text: t.title }),
    meta: [mt(cycleLabel(t)), projTag(t), mt(`다음 차례 ${md(next)} 주`)],
    trail: [rowActs(t)],
    onClick: () => openDetail(t.id),
  })));
}
function recXp(task) {
  const e = getEntry(task.id) || {};
  const endF = dateField("endDate", e.endDate, { label: "종료 예정일 고르기" });
  const end = endF.input;
  end.classList.add("fin");
  end.addEventListener("change", () => {
    const v = normDate(end.value);
    if (end.value && !v) { end.classList.add("bad"); return; }
    A.setEntry(state.data, task.id, state.weekId, { endDate: v }); render();
  });
  const left = el("div", { class: "xp-col" },
    fieldBlock(shortWeek(state.weekId) + " 코멘트",
      makeEditable({ ...entryField(task.id, "comment"), placeholder: "이번 주 코멘트를 입력하세요", label: `${task.title} — ${shortWeek(state.weekId)} 코멘트` })),
    fieldBlock("업무 메모", memoField(task, "누르면 업무 메모를 입력합니다 (중단할 때까지 유지)")));
  const right = el("div", { class: "xp-col" },
    fieldBlock("종료 예정일 (이번 주)", endF),
    relatedMemoBlock(task));
  return xpWrap([el("div", { class: "xp-grid" }, left, right)], xpActions(task));
}
/** 반복 업무 종료 예정일: 열 대신 보조 줄에 '종료 예정 9/30 · D-2' */
function endDateMeta(d, done) {
  const st = dueStatus(d, state.today, { done });
  return el("span", { class: "mt endm" }, "종료 예정 " + md(d),
    st ? el("span", { class: "rdx " + ({ seal: "seal", caution: "ct" }[st.tone] || "muted"), text: " · " + st.label }) : null);
}
function cycleLabel(t) {
  const wd = t.weekday ? " · " + DAY_KO[t.weekday] : "";
  if (t.cycle === "daily") return "매일";
  if (t.cycle === "weekly") return "매주" + wd;
  if (t.cycle === "biweekly") return "격주" + wd;
  const w = { "1": "첫째", "2": "둘째", "3": "셋째", "4": "넷째", "last": "마지막" }[t.monthlyWeek] || "";
  return `매월 ${w} 주` + wd;
}
function missedBadge(task) {
  // 직전 "주기상 해당" 주차에 수행하지 않았으면 표시 (4.2, 5.4)
  return missedPrev(task, state.data, state.weekId) ? el("span", { class: "badge bc nb", text: "직전 미수행" }) : null;
}
/** 체크칸 1개(좁은 화면, 매일 외 주기). 수행한 요일을 옆에 보여 준다. */
function oneCheck(task, e, dates) {
  const doneDk = e.doneDay;
  const pickDay = () => {
    const i = dates.indexOf(state.today);
    if (i >= 0) return DAYS[i]; // 이번 주를 보고 있으면 오늘
    if (task.weekday) return task.weekday; // 정해 둔 수행 요일
    return state.weekId < weekIdOf(state.today) ? "fri" : "mon"; // 지난 주차는 금요일, 앞 주차는 월요일로
  };
  const label = doneDk && e.doneDate ? md(e.doneDate) : doneDk ? `${DAY_KO[doneDk]} ${md(dates[DAYS.indexOf(doneDk)])}` : (task.weekday ? `${DAY_KO[task.weekday]}요일` : "");
  return el("span", { class: "one" },
    label && !(doneDk && e.doneDate) ? el("small", { class: "one-l" + (doneDk ? " on" : ""), text: label }) : null,
    el("button", { class: "bx " + (doneDk ? "on" : "lt"), attrs: { type: "button", "aria-pressed": String(!!doneDk),
      "aria-label": doneDk ? `${label} 수행 — 누르면 취소` : "이번 주 수행" },
      on: { click: () => toggleDoneDay(task, doneDk || pickDay()) } }));
}
function dayCheck(task, e, dk) {
  if (task.cycle === "daily") {
    const on = e.checks && e.checks[dk];
    return el("button", { class: "bx" + (on ? " on" : ""), attrs: { "aria-label": DAY_KO[dk], "aria-pressed": String(!!on) },
      on: { click: () => toggleDaily(task, dk) } });
  }
  const isDone = e.doneDay === dk;
  return el("button", { class: "bx " + (isDone ? "on" : "lt"), attrs: { "aria-label": DAY_KO[dk], "aria-pressed": String(isDone) },
    on: { click: () => toggleDoneDay(task, dk) } });
}

// ── 섹션: 주간 업무 ──
function renderAdhoc() {
  let list = visibleTasks("adhoc");
  // 미완료 먼저(4.3), 그 안에서 마감 임박순(마감 미정 마지막). 방금 완료한 업무는 되돌릴 수 있게 이번에는 그 자리에 둔다.
  if (state.recentDone.weekId !== state.weekId) state.recentDone = { weekId: state.weekId, ids: new Set() };
  const sinks = (t) => t.status === "done" && !state.recentDone.ids.has(t.id);
  const manual = adhocManual();
  // 직접 정한 순서(끌어서 옮긴 뒤)면 order 순, 아니면 마감 임박순. 어느 쪽이든 완료는 아래로.
  list = (manual ? sortByOrder(list) : list.slice()).sort((a, b) => {
    if (sinks(a) !== sinks(b)) return sinks(a) ? 1 : -1;
    if (manual) return 0;
    const av = dueSortKey(a), bv = dueSortKey(b); // 같은 날은 이른 마감 시간 먼저(v4.14)
    if (av !== bv) return av < bv ? -1 : 1;
    return (a.createdAt || "") < (b.createdAt || "") ? -1 : 1;
  });
  const total = list.length;
  const summary = summaryChips("adhoc", [
    ["undone", "미완료", list.filter(ADHOC_FILTERS.undone).length],
    ["waiting", "회신 대기", list.filter(ADHOC_FILTERS.waiting).length],
    ["overdue", "마감 초과", list.filter(ADHOC_FILTERS.overdue).length, "over"],
  ]);
  const f = ADHOC_FILTERS[state.filter.adhoc];
  if (f) list = list.filter(f);
  const sec = sectionShell("i-list", "주간 업무", summary, "adhoc");
  if (manual) sec.querySelector(".fold").before(el("button", { class: "xall", text: "마감순으로", attrs: { type: "button", title: "직접 정한 순서를 그만두고 마감 임박순으로 정렬" },
    on: { click: () => { setAdhocManual(false); render(); toast("주간 업무를 마감 임박순으로 정렬했습니다"); } } }));
  if (total === 0) { sec.append(emptyAdd("이번 주 주간 업무가 없습니다.", "주간 업무 추가", "adhoc")); return sec; }
  if (list.length === 0) { sec.append(el("div", { class: "empty", text: "조건에 맞는 업무가 없습니다." })); return sec; }

  sec.append(el("div", { class: "row rh r-adhoc", attrs: { "aria-hidden": "true" } },
    el("div", { class: "rl" }), el("div", { class: "rm", text: "업무 내용" }),
    el("div", { class: "rd", text: "마감" }), el("div", { class: "rs", text: "상태" }), el("div", { class: "ra" })));

  list.forEach((task) => {
    const done = task.status === "done";
    const open = state.detailId === task.id;
    const rc = relatedCount(task);
    const dc = () => [dueButton(task, dateCol(task.dueDate, done, { time: task.dueTime }))];
    sec.append(taskRow({
      kind: "adhoc", id: task.id, open,
      lead: [grip(task), toggle(task, done)],
      title: struckText(task.title, task.id, done),
      meta: [deptTag(task), projTag(task), mOnly(...dc()), ...adhocBadges(task), rc ? mt(`관련 메모 ${rc}`) : null],
      preview: adhocPreview(task),
      date: dc(), side: [statusPicker(task)], trail: [rowActs(task)],
      onClick: () => openDetail(task.id),
    }));
  });
  return sec;
}
const ADHOC_FILTERS = {
  undone: (t) => t.status !== "done",
  waiting: (t) => t.status === "waiting",
  overdue: (t) => t.status !== "done" && !!t.dueDate && t.dueDate < state.today,
};
function adhocXp(task) {
  const left = el("div", { class: "xp-col" },
    fieldBlock("업무 메모", memoField(task, "누르면 업무 메모를 입력합니다 (이 업무가 끝날 때까지 유지)")));
  const right = el("div", { class: "xp-col" });
  const hist = (task.dueHistory || []).filter((h) => h.to);
  if (hist.length) {
    const block = fieldBlock("마감일 변경 이력");
    block.append(el("div", { class: "ref", text: "최초 " + (originalDue(task.dueHistory) ? md(originalDue(task.dueHistory)) : "미정") + ` · 연기 ${deferralCount(task.dueHistory)}회` }));
    hist.forEach((h) => block.append(el("div", { class: "prevc", text: (h.from ? dueText(h.from, h.fromTime) : "미정") + " → " + dueText(h.to, h.toTime) })));
    right.append(block);
  }
  right.append(relatedMemoBlock(task));
  return xpWrap([el("div", { class: "xp-grid" }, left, right)], xpActions(task));
}
// 관련 메모 목록 + 출처. 연결·해제는 펼친 영역 아래 [메모 연결].
function relatedMemoBlock(task) {
  if (!isOn(state.data, "note")) return null;
  const block = fieldBlock("관련 메모");
  const src = task.sourceNoteId && state.data.notes[task.sourceNoteId];
  if (src && !src.deleted) {
    block.append(el("div", { class: "memoitem" }, el("span", { class: "src", text: "출처 " }),
      el("button", { class: "link", text: noteLabel(src), on: { click: () => openEdit(src) } })));
  }
  // 출처 메모가 관련 메모로도 연결돼 있으면 '출처' 한 줄로만 보여준다
  const linked = linkedNotes(task.id).filter((n) => n.id !== task.sourceNoteId);
  linked.forEach((n) => block.append(el("div", { class: "memoitem" },
    el("button", { class: "link", text: noteLabel(n), on: { click: () => openEdit(n) } }))));
  if (!src && linked.length === 0) block.append(el("div", { class: "ref", text: "연결된 메모 없음" }));
  return block;
}
const ST = { todo: ["미착수", "bn"], doing: ["진행중", "bb"], waiting: ["회신 대기", "bc"], done: ["완료", "bd"] }; // 완료는 모든 테마에서 회색(끝난 일은 조용히 물러나게)
function statusBadge(task) { const [l, c] = ST[task.status] || ["", "bn"]; return el("span", { class: "badge " + c, text: l }); }
const ST_TONE = { bn: "n", bb: "b", bc: "c", bd: "d" };
/** 주간 업무 행의 상태 배지 = 누르면 상태 고르기 메뉴 */
function statusPicker(task) {
  const [l, c] = ST[task.status] || ["", "bn"];
  const b = el("button", { class: "badge stpick " + c, attrs: { type: "button", "aria-haspopup": "menu", "aria-label": `상태: ${l}. 바꾸기` } },
    el("span", { text: l }), icon("i-down", "stdn"));
  b.addEventListener("click", async (e) => {
    e.stopPropagation();
    const items = Object.entries(ST).map(([value, [label, cls]]) => ({ value, label, tone: ST_TONE[cls] }));
    const v = await pickMenu(b, items, task.status, { width: 160, label: "상태" });
    if (!v || v === task.status) return;
    const before = structuredClone(task);
    A.setStatus(task, v, actx());
    showStatusChange(task, before.status === "done");
    // 상태만 바꾼다. 회신 대기여도 상세 패널을 열지 않는다(대기 대상은 상세에서 나중에 적는다, 1.15.3 사용자 요청)
    if (v === "done") offerUndo(task, before, "완료 처리했습니다");
  });
  return b;
}
function adhocBadges(task) {
  const out = [];
  const n = weekOrdinal(task, state.weekId);
  if (n > 1 && task.status !== "done") out.push(el("span", { class: "badge bn nb", text: `${n}주째` }));
  // '연기 N회' 배지는 행에서 숨김(사용자 요청). 연기 이력(dueHistory)은 계속 기록되어
  // 검색 필터·상세에서 활용한다. deferralCount 는 그 용도로 유지.
  return out;
}
/** 주간 업무 미리보기 줄: 대기 N일·대기 대상 / 출처 메모 / 메모 첫 줄 (4.3) */
function adhocPreview(task) {
  const bits = [];
  if (task.status === "waiting" && task.waitingSince) {
    const days = Math.max(0, Math.round((new Date(state.today) - new Date(task.waitingSince)) / 86400000));
    bits.push(`대기 ${days}일` + (task.waitingFor ? `: ${task.waitingFor}` : ""));
  }
  const src = task.sourceNoteId && isOn(state.data, "note") && state.data.notes[task.sourceNoteId];
  if (src && !src.deleted) bits.push(`출처: ${md(src.date)} ${src.title}`);
  const pv = previewOf(task.memo, bits.join(" · "));
  if (pv && task.memo && task.memoWeek && task.memoWeek !== state.weekId) pv.append(el("span", { class: "pvn", text: `${shortWeek(task.memoWeek)} 메모` }));
  return pv;
}

// ── 섹션: 메모 ──
const KIND = { meeting: "회의", training: "연수", etc: "기타" };
const WD_KO = ["일", "월", "화", "수", "목", "금", "토"];
function renderNotes() {
  const list = Object.values(state.data.notes).filter((n) => !n.deleted && n.weekId === state.weekId)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const sec = sectionShell("i-doc", "메모", folded.has("note") && list.length ? `이번 주 ${list.length}건` : "", "note");
  if (list.length === 0) { sec.append(emptyAdd("이번 주 메모가 없습니다. 생각나는 것을 바로 적으세요.", "메모 추가", "note")); return sec; }
  list.forEach((note) => {
    const day = `${md(note.date)} ${WD_KO[new Date(note.date).getDay()]}`;
    const row = taskRow({
      kind: "note", id: note.id, attr: "data-nid",
      title: el("span", { text: note.title || `${md(note.date)}(${WD_KO[new Date(note.date).getDay()]}) ${noteFallbackName(state.data, note.kind)}` }),
      meta: [mOnly(mt(day)), noteKindsShown(state.data) ? mt(noteKindTag(state.data, note.kind), "kind") : null, mt(relatedNoteMeta(note))],
      preview: previewOf(note.body),
      date: [el("span", { class: "rdl", text: day })],
      trail: [rowActs(note)],
      onClick: () => openNoteEditor(note),
    });
    row.setAttribute("tabindex", "0");
    row.setAttribute("role", "button");
    row.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) openNoteEditor(note); });
    sec.append(row);
  });
  return sec;
}
function relatedNoteMeta(note) {
  const rel = (note.relatedTaskIds || []).filter((id) => state.data.tasks.some((t) => t.id === id && !t.deleted && isOn(state.data, t.type))).length;
  const follow = state.data.tasks.filter((t) => t.sourceNoteId === note.id && !t.deleted).length;
  const p = [];
  if (rel) p.push(`관련 업무 ${rel}`);
  if (follow) p.push(`후속 업무 ${follow}`);
  return p.join(" · ");
}

// ── 공통 조각 ──
// 섹션 머리: [아이콘] 제목 요약. 추가는 상단 [+ 추가](아이폰은 오른쪽 아래 +) 한 곳에서만 한다.
// 섹션 접기(이 기기 화면 설정만 — 동기화 데이터가 아니다). 기본은 모두 펼침.
const FOLD_KEY = "worklog.folded";
const folded = new Set((() => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || "[]"); } catch (_) { return []; } })());
function setFolded(kind, on) {
  if (on === folded.has(kind)) return false;
  if (on) folded.add(kind); else folded.delete(kind);
  try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); } catch (_) {}
  return true;
}
/** 접힌 섹션의 업무로 이동·강조해야 하면 먼저 펼친다. */
function unfoldFor(type) { setFolded(type, false); }
/**
 * 섹션 접기·펼치기를 부드럽게: 카드 높이를 지금 높이 → 목표 높이로 줄이거나 늘리고, 안쪽 내용은 옅어지거나 나타난다.
 * 아래 섹션들도 높이 변화에 따라 함께 따라 움직인다. 움직임 줄이기 설정이면 바로 바꾼다.
 */
const FOLD_MS = 280;
const FOLD_EASE = "cubic-bezier(.2,.7,.2,1)";
function toggleFoldAnimated(kind) {
  const closing = !folded.has(kind);
  const find = () => document.querySelector(`#main section.card[data-kind="${CSS.escape(kind)}"]`);
  const sec = find();
  if (!sec || reducedMotion() || typeof sec.animate !== "function") { setFolded(kind, closing); render(); return; }
  if (sec._foldAnim) return; // 움직이는 중에 다시 누르면 무시(끝나면 상태가 맞춰진다)
  const body = (s) => [...s.children].filter((c) => !c.classList.contains("st"));
  const chev = (s) => s.querySelector(".st .fold .i");
  if (closing) {
    // 목표 높이: 접힌 모양을 잠깐 입혀 재고 바로 되돌린다(그려지기 전이라 깜빡이지 않는다)
    const from = sec.getBoundingClientRect().height;
    sec.classList.add("folded");
    const to = sec.getBoundingClientRect().height;
    sec.classList.remove("folded");
    sec.style.overflow = "hidden";
    const opts = { duration: FOLD_MS, easing: FOLD_EASE, fill: "forwards" };
    sec._foldAnim = sec.animate([{ height: from + "px" }, { height: to + "px" }], opts);
    body(sec).forEach((c) => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FOLD_MS * 0.6, easing: "ease-out", fill: "forwards" }));
    chev(sec)?.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(-90deg)" }], opts);
    // 도중에 동기화 등으로 화면이 다시 그려져 애니메이션이 취소돼도 누른 결과(접힘)는 남긴다
    let applied = false;
    const apply = () => { if (applied) return; applied = true; setFolded(kind, true); render(); };
    sec._foldAnim.onfinish = apply;
    sec._foldAnim.oncancel = apply;
    return;
  }
  // 펼치기: 접힌 높이에서 시작해 새로 그린 카드의 실제 높이까지 늘린다
  const from = sec.getBoundingClientRect().height;
  setFolded(kind, false);
  render();
  const ns = find();
  if (!ns) return;
  const to = ns.getBoundingClientRect().height;
  ns.style.overflow = "hidden";
  const a = ns.animate([{ height: from + "px" }, { height: to + "px" }], { duration: FOLD_MS, easing: FOLD_EASE });
  ns._foldAnim = a;
  body(ns).forEach((c) => c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FOLD_MS, delay: FOLD_MS * 0.25, easing: "ease-out", fill: "backwards" }));
  chev(ns)?.animate([{ transform: "rotate(-90deg)" }, { transform: "rotate(0deg)" }], { duration: FOLD_MS, easing: FOLD_EASE });
  const done = () => { ns.style.overflow = ""; ns._foldAnim = null; };
  a.onfinish = done; a.oncancel = done;
}
function sectionShell(iconId, title, summary, kind) {
  const isFolded = folded.has(kind);
  const toggleFold = () => toggleFoldAnimated(kind);
  const st = el("div", { class: "st" }, icon(iconId),
    el("h2", {}, el("button", { class: "st-tg", text: title, attrs: { type: "button", "aria-expanded": String(!isFolded), title: isFolded ? "펼치기" : "접기" }, on: { click: toggleFold } })));
  if (summary) st.append(summary.nodeType ? summary : el("span", { class: "sm", text: summary }));
  st.append(el("button", { class: "fold", attrs: { type: "button", "aria-label": `${title} ${isFolded ? "펼치기" : "접기"}`, "aria-expanded": String(!isFolded), title: isFolded ? "펼치기" : "접기" },
    on: { click: toggleFold } }, icon("i-down")));
  return el("section", { class: "card" + (isFolded ? " folded" : ""), attrs: { "data-kind": kind } }, st);
}
/** 네 섹션이 모두 빈 주(처음 시작한 주 등): 섹션 위에 그림과 한 줄을 한 번만 둔다. 하나라도 있으면 없음 */
function renderEmptyWeek() {
  if (["project", "recurring", "adhoc"].some((t) => visibleTasks(t).length)) return "";
  if (Object.values(state.data.notes).some((n) => n && !n.deleted && n.weekId === state.weekId)) return "";
  return el("div", { class: "week-empty" }, illust("empty"), el("p", { text: "이번 주 기록이 아직 없습니다. 위 입력줄에서 첫 업무를 추가하세요." }));
}
/** 빈 섹션 안내 + 그 종류로 추가 창을 여는 링크 */
function emptyAdd(text, label, type) {
  return el("div", { class: "empty" }, text + " ",
    el("button", { class: "link", text: label, attrs: { type: "button" }, on: { click: () => focusAddBar(type) } }));
}
function toggle(task, done) {
  return el("button", { class: "tog" + (done ? " done" : "") + (done && state.animateTaskId === task.id ? " pop" : ""), attrs: { "aria-label": `${task.title || "업무"} ${done ? "완료 취소" : "완료 처리"}`, "aria-pressed": String(done) },
    on: { click: () => toggleDone(task) } });
}
function rowActs(task) {
  return el("span", { class: "rowacts" },
    el("button", { class: "b", attrs: { "aria-label": `${task.title || "업무"} 메뉴`, "aria-haspopup": "menu", type: "button" },
      on: { click: (e) => { e.stopPropagation(); openRowMenu(e.currentTarget, task); } } }, icon("i-dots")));
}

// ── 상세 보기 (PC 오른쪽 패널 / 아이폰 하단 시트) ──
// 행을 누르면 그 자리에서 펼치지 않고 상세 패널을 연다. 내용은 render() 때마다 다시 채운다.
function openDetail(id, { edit = false, back = null } = {}) {
  const t = taskById(id);
  if (!t || t.deleted) return;
  const go = () => {
    state.tidy = null; // 살펴보기가 열려 있었으면 상세로 바꾼다
    state.detailBack = back || (state.detailId === id ? state.detailBack : null); // 같은 업무의 편집으로 바꿀 땐 그대로 둔다
    state.detailId = id;
    state.detailEdit = edit;
    openPanel({ label: "업무 상세", onClose: () => { state.detailId = null; state.detailEdit = false; state.detailBack = null; markSelected(); } });
    renderDetail();
    markSelected();
    // 편집이면 제목 칸에 커서(메뉴가 닫히며 포커스를 돌려준 뒤에)
    if (edit) { expandPanel(); setTimeout(() => document.querySelector(".dpan .tf-title")?.focus({ preventScroll: true }), 30); }
  };
  if (noteEditorOpen()) closeNoteEditor().then(go); else go();
}
/** 목록에서 지금 열린 업무 행만 선택 표시 */
function markSelected() {
  document.querySelectorAll("#main .row.open").forEach((r) => r.classList.remove("open"));
  if (state.detailId) rowById(state.detailId)?.classList.add("open");
}
const rowById = (id) => document.querySelector(`#main [data-tid="${CSS.escape(id)}"]`);
const KIND_LABEL = { project: "프로젝트", recurring: "반복 업무", adhoc: "주간 업무" };
/** 목록만 다시 그린다(상세 패널은 그대로 — 패널 안에서 다음 칸을 누르는 중일 수 있다) */
function refreshList() { state.keepPanel = true; try { render(); } finally { state.keepPanel = false; } }
function renderDetail() {
  if (!state.detailId || state.keepPanel) return;
  const task = taskById(state.detailId);
  if (!task || task.deleted) { closePanel(); return; }
  if (!panelOpen()) return;
  const type = task.type;
  const inWeek = isVisible(task, state.weekId);
  const done = type === "recurring" ? task.status === "stopped" : task.status === "done";
  const struck = type === "recurring" ? isStruck(task, getEntry(task.id)) : done;
  const head = [backToNote(), el("div", { class: "dp-kind" }, el("span", { text: KIND_LABEL[type] }),
    inWeek ? el("span", { class: "dp-wk", text: shortWeek(state.weekId) }) : null)];
  if (state.detailEdit) {
    head.push(el("h2", { class: "dp-title", text: `${FORM_NAME[type]} 편집` }));
    const form = buildForm(type, task, () => { state.detailEdit = false; render(); }, { onSaved: refreshList });
    fillPanel(head, [el("div", { class: "dp-form" }, form)]);
    return;
  }
  head.push(el("div", { class: "dp-tl" },
    type === "recurring" ? null : toggle(task, done),
    el("h2", { class: "dp-title" }, struckText(task.title, task.id, struck))));
  const facts = el("div", { class: "dp-facts" });
  if (type === "adhoc") {
    facts.append(statusPicker(task), dueButton(task, dateCol(task.dueDate, done, { time: task.dueTime })));
    facts.append(...[deptTag(task), projLink(task)].filter(Boolean));
    adhocBadges(task).forEach((b) => facts.append(b));
    if (task.status === "waiting") {
      const days = task.waitingSince ? Math.max(0, Math.round((new Date(state.today) - new Date(task.waitingSince)) / 86400000)) : 0;
      facts.append(el("span", { class: "badge bc nb", text: `대기 ${days}일` }), task.waitingFor ? mt(task.waitingFor) : null);
    }
  } else if (type === "project") {
    if (inWeek && task.status !== "done") facts.append(healthPicker(task));
    facts.append(dueButton(task, dateCol(task.targetDate, done, { prefix: "목표", empty: "목표 없음" })));
    if (task.status === "hold") facts.append(mt("보류"));
  } else {
    facts.append(...[mt(cycleLabel(task)), projLink(task)].filter(Boolean));
    if (inWeek) { const mb = missedBadge(task); if (mb) facts.append(mb); }
    if (task.status === "stopped") facts.append(mt("중단"));
  }
  head.push(facts);
  let body;
  if (!inWeek) {
    body = [el("p", { class: "dp-note", text: `${shortWeek(state.weekId)}에는 표시되지 않는 업무라 주차 기록 칸은 숨겼습니다.` }),
      xpWrap([el("div", { class: "xp-grid" }, el("div", { class: "xp-col" }, fieldBlock("메모", memoField(task, "누르면 메모를 입력합니다"))), relatedMemoBlock(task))],
        xpActions(task, type === "project" ? [["이력 보기", () => openHistory(task)]] : []))];
  } else if (type === "project") body = [projXp(task)];
  else if (type === "recurring") body = [...carriedFields(task), recChecks(task), recXp(task)];
  else body = [adhocXp(task)];
  if (!inWeek && type === "recurring") body.unshift(...carriedFields(task));
  fillPanel(head, body);
}
/** 메모에서 연 상세 맨 위: 보던 메모로 돌아간다 */
function backToNote() {
  const b = state.detailBack, n = b && state.data.notes[b.noteId];
  if (!n || n.deleted) return null;
  return el("button", { class: "dp-backnote", attrs: { type: "button" }, on: { click: () => openNoteEditor(n, null, b) } }, icon("i-down"), "메모로 돌아가기");
}
/** 상세의 반복 업무 이번 주 체크(월~금). 아이폰 목록에는 체크칸이 1개뿐이라 여기서 요일을 고른다. */
function recChecks(task) {
  const e = getEntry(task.id) || {};
  const dates = weekDaysMonToFri(state.weekId);
  const box = el("div", { class: "dp-days", attrs: { role: "group", "aria-label": "이번 주 수행" } });
  dates.forEach((dt, i) => box.append(el("span", { class: "c" + (dt === state.today ? " tcol" : "") },
    el("b", { text: DAY_KO[DAYS[i]] }), el("small", { text: md(dt) }), dayCheck(task, e, DAYS[i]))));
  return fieldBlock(task.cycle === "daily" ? "이번 주 수행 (요일마다)" : "이번 주 수행한 요일", box);
}
/** 메모 편집기와 상세 패널은 같은 자리(오른쪽)를 쓰므로 하나만 연다 */
function openNoteEditor(n, pre, view) {
  if (panelOpen()) closePanel();
  return openNoteEditorRaw(n, pre, view);
}

// ── 조작: 기록을 바꾸는 일은 core/actions.js를 거치고, 여기서는 화면만 다시 그린다 ──
/** actions에 넘길 지금 맥락(보고 있는 주차·오늘) */
function actx() { return { weekId: state.weekId || weekIdOf(state.today), today: state.today }; }
function toggleDone(task) {
  const before = structuredClone(task);
  A.toggleDone(task, actx());
  showStatusChange(task, before.status === "done");
  if (task.status === "done") offerUndo(task, before, "완료 처리했습니다");
}

// ── 완료·되돌리기 움직임 ──
// 완료: 그 자리에서 펜으로 긋고(STRIKE_MS) → 다 그으면 목록 아래로 스르륵 내려간다.
// 되돌리기: 선을 거둬들이며 원래 자리(위)로 스르륵 올라간다.
const STRIKE_MS = 560;
const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let sinkTimer = 0;
function showStatusChange(task, wasDone) {
  const isDone = task.status === "done";
  if (isDone && !wasDone) {
    state.animateTaskId = task.id;
    markRecentDone(task); // 긋는 동안은 그 자리에
    render();
    // 여러 개를 연달아 완료하면 마지막 선을 다 그은 뒤 한꺼번에 내려간다
    clearTimeout(sinkTimer);
    sinkTimer = setTimeout(sinkRecentDone, reducedMotion() ? 0 : STRIKE_MS + 140);
  } else if (!isDone && wasDone) {
    state.recentDone.ids.delete(task.id);
    state.unstrikeTaskId = task.id;
    animatedRender(task.id);
  } else render();
}
function sinkRecentDone() {
  const ids = [...state.recentDone.ids].filter((id) => taskById(id)?.status === "done");
  state.recentDone.ids.clear();
  if (!ids.length || state.view !== "week" || state.detailEdit) return;
  // 입력 중이면 화면을 다시 그리지 않는다(다음 그리기 때 제자리로 간다)
  const a = document.activeElement;
  if (a && a !== document.body && a.closest && a.closest("#main") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  animatedRender(ids[ids.length - 1]);
}
/** 다시 그리면서, 자리가 바뀐 행은 원래 자리에서 새 자리로 미끄러지게 한다(FLIP). */
function animatedRender(moverId) {
  const before = new Map();
  document.querySelectorAll("#main .row[data-tid]").forEach((r) => before.set(r.getAttribute("data-tid"), r.getBoundingClientRect().top));
  render();
  if (reducedMotion()) return;
  document.querySelectorAll("#main .row[data-tid]").forEach((r) => {
    const id = r.getAttribute("data-tid"), was = before.get(id);
    if (was == null) return;
    const dy = was - r.getBoundingClientRect().top;
    if (Math.abs(dy) < 1 || !r.animate) return;
    const mover = id === moverId;
    if (mover) r.classList.add("moving");
    const an = r.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      { duration: mover ? Math.min(620, 360 + Math.abs(dy) * 0.25) : 380, easing: "cubic-bezier(.22,.8,.24,1)" });
    an.onfinish = an.oncancel = () => r.classList.remove("moving");
  });
}
function markRecentDone(task) {
  if (state.recentDone.weekId !== state.weekId) state.recentDone = { weekId: state.weekId, ids: new Set() };
  state.recentDone.ids.add(task.id);
}
/** 되돌리기 띠: 바뀌기 전 업무 값으로 돌려놓는다(시각만 새로 — 다른 기기에도 되돌린 값이 이긴다) */
function offerUndo(task, before, msg) {
  toast(msg, { action: { label: "되돌리기", onClick: () => {
    const wasDone = task.status === "done";
    A.revertTask(task, before);
    // 살펴보기에서 완료한 뒤 되돌리면 "하나 끝" 같은 완료 반응을 남기지 않는다(18.5 오해 방지)
    if (state.tidy && wasDone && task.status !== "done") tidyUndone();
    showStatusChange(task, wasDone);
    toast("되돌렸습니다");
  } } });
}
function ensureEntry(taskId, weekId = state.weekId) { return A.ensureEntry(state.data, taskId, weekId); }
function toggleCheck(task, dk) {
  const e = A.toggleCheck(state.data, task, state.weekId, dk);
  state.animateTaskId = isStruck(task, e) ? task.id : null;
  render();
}
/** 지난 주차에서 미룬 반복 업무를 오늘 수행으로. 줄이 바로 사라지므로 되돌리기를 함께 보여 준다(1.21.9) */
function doCarried(c) {
  A.completeCarried(state.data, c.task.id, c.weekId, actx());
  render();
  toast("수행으로 기록했습니다", { action: { label: "되돌리기", onClick: () => {
    A.undoCarried(state.data, c.task.id, c.weekId, actx()); render(); toast("되돌렸습니다");
  } } });
}
const carriedFrom = (c) => (c.weekId === addDays(weekIdOf(state.today), -7) ? "지난주에서 미룸" : `${md(c.weekId)} 주에서 미룸`);
/** 상세: 지난 주차에서 미뤄 온 업무면 그 종료 예정일을 여기서 다시 바꿀 수 있게 한다 */
function carriedFields(task) {
  if (state.weekId !== weekIdOf(state.today)) return [];
  return carriedRecurring(state.data, state.today).filter((c) => c.task.id === task.id).map((c) => {
    const f = dateField("carriedEnd", c.endDate, { label: "미룬 업무 종료 예정일 고르기" }), i = f.input;
    i.classList.add("fin");
    i.addEventListener("change", () => {
      const v = normDate(i.value);
      if (i.value && !v) { i.classList.add("bad"); return; }
      A.setEntry(state.data, task.id, c.weekId, { endDate: v }); render();
    });
    return fieldBlock(`종료 예정일 (${carriedFrom(c)})`, f);
  });
}
const toggleDaily = toggleCheck, toggleDoneDay = toggleCheck;

// ── 추가/편집 폼 ──
function taskKind(t) { return t.type || "note"; }
function defaultNoteDate() {
  const mon = state.weekId, sun = addDays(state.weekId, 6);
  return (state.today >= mon && state.today <= sun) ? state.today : mon;
}
function rememberDept(d) { A.rememberDept(state.data.settings, d); }
/**
 * 마감 예정일 변경 + 변경 이력 기록 (4.3)
 * nt(마감 시간, v4.14): 넘기지 않으면 지금 시간을 그대로 둔다(날짜만 옮기기). 마감일을 지우면 시간도 지운다.
 */
function setDue(task, nd, nt) { return A.setDue(task, nd, nt); }
/** 날짜 읽기: YYYY-MM-DD 외에 20260925, 0925, 9/25, 9.25, 2026.9.25 도 받는다. 아니면 null */
function normDate(v) { return normDateCore(v, state.today); }
// ── 순서 바꾸기 ──
// 행 왼쪽의 손잡이(⠿)를 위아래로 끌면(마우스·트랙패드·터치 모두 pointer 이벤트) 같은 섹션 안에서 자리를 옮긴다.
// 손잡이에 포커스가 있으면 ↑↓ 키로 한 칸씩. 옮긴 업무의 order만 바꿔 기기 간 병합에도 순서가 유지된다.
// 주간 업무는 기본이 마감순 자동 정렬이고, 한 번 끌면 '직접 정한 순서'(settings.adhocOrder = "manual")로 바뀐다.
const adhocManual = () => state.data.settings.adhocOrder === "manual";
function setAdhocManual(on) { A.setSetting(state.data.settings, "adhocOrder", on ? "manual" : "due"); }
function grip(task) {
  const b = el("button", { class: "grip", attrs: { type: "button", title: "끌어서 순서 바꾸기", "aria-label": `${task.title || "업무"} 순서 바꾸기 (위아래 화살표)` } }, icon("i-grip"));
  b.addEventListener("pointerdown", (e) => startDrag(e, task, b));
  b.addEventListener("click", (e) => e.stopPropagation());
  b.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const ids = shownIds(b.closest(".row"));
    const i = ids.indexOf(task.id), j = i + (e.key === "ArrowUp" ? -1 : 1);
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    applyOrder(task, ids);
    requestAnimationFrame(() => document.querySelector(`#main [data-tid="${CSS.escape(task.id)}"] .grip`)?.focus({ preventScroll: true }));
  });
  return b;
}
/** 같은 섹션에 지금 보이는 업무 행들(보이는 순서) */
function shownRows(row) { return [...row.parentNode.children].filter((r) => r.matches(".row[data-tid]")); }
function shownIds(row) { return shownRows(row).map((r) => r.getAttribute("data-tid")); }
function startDrag(e, task, handle) {
  if (e.button !== 0) return;
  const row = handle.closest(".row");
  const rows = shownRows(row);
  if (rows.length < 2) return;
  e.preventDefault();
  try { handle.setPointerCapture(e.pointerId); } catch (_) {}
  const startY = e.clientY, startScroll = window.scrollY;
  let moved = false, before = undefined, lastY = e.clientY, raf = 0;
  const clearMarks = () => rows.forEach((r) => r.classList.remove("drop-before", "drop-after"));
  const place = () => {
    const dy = lastY - startY + (window.scrollY - startScroll);
    row.style.transform = `translateY(${dy}px)`;
    // 놓을 자리: 손가락(포인터)이 어느 행의 가운데보다 위에 있는가
    const others = rows.filter((r) => r !== row);
    const tgt = others.find((r) => { const b = r.getBoundingClientRect(); return lastY < b.top + b.height / 2; });
    before = tgt ? tgt.getAttribute("data-tid") : null;
    clearMarks();
    if (tgt) tgt.classList.add("drop-before"); else others[others.length - 1].classList.add("drop-after");
  };
  // 화면 위·아래 끝 근처에서는 저절로 스크롤
  const edge = () => {
    raf = 0;
    if (!moved) return;
    const m = 64, v = lastY < m ? -(m - lastY) / 4 : lastY > window.innerHeight - m ? (lastY - (window.innerHeight - m)) / 4 : 0;
    if (v) { window.scrollBy(0, v); place(); raf = requestAnimationFrame(edge); }
  };
  const move = (ev) => {
    lastY = ev.clientY;
    if (!moved) {
      if (Math.abs(lastY - startY) < 4) return;
      moved = true;
      row.classList.add("dragging");
      document.body.classList.add("reordering");
    }
    place();
    if (!raf) raf = requestAnimationFrame(edge);
  };
  const end = (ev) => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
    cancelAnimationFrame(raf);
    clearMarks();
    row.classList.remove("dragging");
    row.style.transform = "";
    document.body.classList.remove("reordering");
    if (!moved || ev.type === "pointercancel" || before === undefined) return;
    const ids = rows.map((r) => r.getAttribute("data-tid")).filter((id) => id !== task.id);
    const at = before ? ids.indexOf(before) : ids.length;
    if (at < 0) return;
    ids.splice(at, 0, task.id);
    if (ids.join() === rows.map((r) => r.getAttribute("data-tid")).join()) return;
    applyOrder(task, ids);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}
/** ids: 옮긴 뒤 보이는 순서. 옮긴 업무 하나의 order만 이웃 사이 값으로 바꾸고, 그럴 수 없으면 보이는 업무를 다시 매긴다. */
function applyOrder(task, ids) {
  const list = ids.map(taskById).filter(Boolean);
  const renumber = () => A.renumber(list, Math.min(...list.map(orderKey)));
  if (task.type === "adhoc" && !adhocManual()) { renumber(); setAdhocManual(true); } // 처음 끌면 지금 보이는 순서에서 출발
  else {
    const i = ids.indexOf(task.id);
    const prev = list[i - 1], next = list[i + 1];
    const v = prev && next ? (orderKey(prev) + orderKey(next)) / 2 : prev ? orderKey(prev) + 1000 : orderKey(next) - 1000;
    if ((prev && !(v > orderKey(prev))) || (next && !(v < orderKey(next)))) renumber();
    else A.setOrder(task, v);
  }
  render();
}
// 텍스트 날짜칸: 9.25 · 9/25 · 0925 · 20260925 모두 받고, 칸을 벗어나면 2026-09-25 로 맞춘다.
// 숫자만 이어 치면(20260930) 치는 동안 2026-09-30 형식으로 바꿔 준다. 아이폰은 점(.)이 있는 숫자 자판.
function dateInput(name, value) {
  const i = el("input", { attrs: { name, type: "text", inputmode: "decimal", placeholder: "예: 9.25", autocomplete: "off", value: value || "" } });
  i.addEventListener("input", () => {
    if (!/^[\d-]+$/.test(i.value)) return; // 9.25 · 9/25 처럼 구분 기호를 쓰는 중이면 건드리지 않는다
    const d = i.value.replace(/\D/g, "").slice(0, 8);
    if (d.length <= 4) return; // 0925 는 월일로 읽는다
    i.value = d.length > 6 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : `${d.slice(0, 4)}-${d.slice(4)}`;
  });
  // 칸을 벗어날 때 정리(다른 change 처리보다 먼저 등록돼 먼저 실행된다)
  i.addEventListener("change", () => {
    const v = normDate(i.value);
    if (v) i.value = v;
    i.classList.toggle("bad", !v && !!i.value.trim()); // 읽을 수 없는 날짜는 빨간 테두리
  });
  return i;
}
/** 날짜칸 + 달력 버튼. 달력에서 고르면 칸에 넣고 change 를 보낸다. → 감싼 칸(.dfield), .input 으로 입력칸 */
function dateField(name, value, { label = "날짜 고르기" } = {}) {
  const input = dateInput(name, value);
  const btn = el("button", { class: "dpbtn", attrs: { type: "button", "aria-label": label, title: label } }, icon("i-cal"));
  btn.addEventListener("click", () => openDatePicker(btn, normDate(input.value), (d) => {
    input.value = d || "";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }));
  const wrap = el("span", { class: "dfield" }, input, btn);
  wrap.input = input;
  return wrap;
}
/**
 * 날짜 고르기 달력. 한 달 격자(일요일부터, 흔한 달력 순서) + [오늘][내일][다음 주 월][지우기]. 화살표로 하루·한 주씩 이동, Enter로 고르기.
 * (주차 이동 달력은 주차가 월요일 시작이라 월요일부터 그대로 둔다)
 * onPick(YYYY-MM-DD | null)
 */
function openDatePicker(anchor, value, onPick, opts = {}) {
  let sel = value || null;
  // 마감 시간(v4.14): opts.time이 있으면(null 포함) 달력 아래에 시간 선택칸을 둔다. onPick(날짜, 시간)
  const withTime = "time" in opts;
  let tsel = opts.time || null;
  let cur = sel || state.today; // 키보드 포커스가 있는 날
  const box = el("div", { class: "rowmenu cal dp", attrs: { role: "dialog", "aria-label": "날짜 고르기" } });
  const pick = (d) => { closeMenu(); onPick(d, d ? tsel : null); anchor.focus({ preventScroll: true }); };
  function draw(focus) {
    const y = +cur.slice(0, 4), m = +cur.slice(5, 7) - 1;
    box.textContent = "";
    const nav = (dm, label) => el("button", { class: "ch", text: dm < 0 ? "‹" : "›", attrs: { type: "button", "aria-label": label },
      on: { click: () => { const t = new Date(y, m + dm, 1); cur = fmt(t); draw(false); } } });
    box.append(el("div", { class: "cal-hd" }, nav(-1, "이전 달"), el("b", { text: `${y}년 ${m + 1}월` }), nav(1, "다음 달")));
    const grid = el("div", { class: "cal-grid", attrs: { role: "grid" } });
    grid.append(el("div", { class: "cal-dows", attrs: { "aria-hidden": "true" } }, ...["일", "월", "화", "수", "목", "금", "토"].map((d) => el("span", { text: d }))));
    const first = fmt(new Date(y, m, 1)), last = fmt(new Date(y, m + 1, 0));
    const sun0 = addDays(first, -toDate(first).getDay()); // 그 달 1일이 든 주의 일요일
    for (let w = sun0; w <= last; w = addDays(w, 7)) {
      const row = el("div", { class: "cal-wk", attrs: { role: "row" } });
      for (let i = 0; i < 7; i++) {
        const d = addDays(w, i);
        const b = el("button", {
          class: "cal-d" + (d.slice(0, 7) === first.slice(0, 7) ? "" : " out") + (d === state.today ? " today" : "") + (i === 0 || i === 6 ? " we" : "") + (d === sel ? " sel" : ""),
          text: String(toDate(d).getDate()),
          attrs: { type: "button", role: "gridcell", tabindex: d === cur ? "0" : "-1", "aria-selected": String(d === sel), "aria-label": `${d}${d === state.today ? " 오늘" : ""}`, "data-d": d },
          on: { click: () => pick(d) },
        });
        row.append(b);
      }
      grid.append(row);
    }
    grid.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!step) return;
      e.preventDefault();
      const nx = addDays(cur, step);
      cur = nx;
      const b = grid.querySelector(`[data-d="${nx}"]`);
      if (b) { grid.querySelectorAll("[tabindex='0']").forEach((x) => x.setAttribute("tabindex", "-1")); b.setAttribute("tabindex", "0"); b.focus(); }
      else draw(true);
    });
    box.append(grid);
    const wd = toDate(state.today).getDay(); // 0=일
    const nextMon = addDays(state.today, ((8 - wd) % 7) || 7);
    const q = (label, d) => el("button", { class: "tb sm", text: label, attrs: { type: "button" }, on: { click: () => pick(d) } });
    let apply = null;
    if (withTime) {
      // 시간만 바꿀 때는 [적용]으로(날짜를 누르면 날짜·시간을 함께 정한다)
      const ts = el("select", { class: "dp-tsel", attrs: { "aria-label": "마감 시간" } });
      [["", "시간 없음"], ...timeOptions(tsel).map((t) => [t, t])].forEach(([v, l]) => {
        const o = el("option", { attrs: { value: v }, text: l }); if (v === (tsel || "")) o.selected = true; ts.append(o);
      });
      apply = el("button", { class: "tb sm pri", text: "적용", attrs: { type: "button" }, on: { click: () => pick(sel) } });
      apply.hidden = true;
      ts.addEventListener("change", () => { tsel = ts.value || null; apply.hidden = !sel || tsel === (opts.time || null); });
      box.append(el("label", { class: "dp-time" }, el("span", { text: "마감 시간" }), ts, apply));
    }
    box.append(el("div", { class: "dp-quick" }, q("오늘", state.today), q("내일", addDays(state.today, 1)), q("다음 주 월", nextMon),
      sel ? el("button", { class: "tb sm ghost", text: "지우기", attrs: { type: "button" }, on: { click: () => pick(null) } }) : null));
    if (focus) box.querySelector(`.cal-d[data-d="${cur}"]`)?.focus();
  }
  draw(false);
  menuAt(anchor, box, 300);
  box.querySelector(`.cal-d[data-d="${cur}"]`)?.focus({ preventScroll: true });
}
// ── 업무 입력 화면 (추가·편집 공통) ──
// 배열 규칙: ① 제목(무엇)을 맨 위 큰 밑줄 칸에 → ② 속성 칸(누가·언제·주기)을 라벨 위 박스형으로 →
// ③ 상태처럼 몇 개 중 하나를 고르는 값은 버튼 묶음 → ④ 맨 아래 오른쪽 [취소][추가]. 주요 버튼이 항상 오른쪽 끝.
// 데스크톱은 그 자리(섹션 안, 편집할 행 자리)에, 아이폰·아이패드 세로는 아래에서 올라오는 시트로 연다.
const isNarrow = () => window.matchMedia("(max-width:1023px)").matches;
// 추가 창구는 하나: 화면 위 입력줄(v4.3). 목록 화면·빈 섹션 링크·단축키도 모두 이 줄로 모인다.
function openAdd(type) { focusAddBar(type); }
// 편집은 상세 패널 안에서(PC 오른쪽 패널 / 아이폰 하단 시트). 메모는 메모 편집기.
function openEdit(task) {
  if (taskKind(task) === "note") { openNoteEditor(task); return; }
  openDetail(task.id, { edit: true });
}

/**
 * 상단 입력줄: [+ 내용] [종류별 칸] [종류 ▾] [추가]
 *  - 주간 업무: 요청부서·마감 / 프로젝트: 목표일 / 반복 업무: 주기·수행 요일 / 메모: 종류·날짜
 *  - 부서는 칸에 쓰거나, 최근 부서 칩을 누르거나, 내용에 "[인사부] 자료 회신 ~12/18"처럼 같이 쓴다
 *  - 부서를 비워도 추가된다(나중에 상세에서 채운다)
 *  - 메모는 [추가]를 누르면 전체 편집기가 열려 바로 받아 적는다
 * 화면을 다시 그려도 적던 내용이 남도록 한 번 만든 줄을 계속 쓴다.
 */
const QA_TYPES = [["adhoc", "주간 업무"], ["project", "프로젝트"], ["recurring", "반복 업무"], ["note", "메모"]];
// 안내 문구: 접혀 있을 땐 한 문장, 펼치면 고른 종류의 예시
const QA_PH_IDLE = "새로운 업무를 여기에 입력하세요";
const QA_PH = { adhoc: "예: [인사부] 수요조사 ~12/18 15시", project: "예: 부서 성과관리 체계 개편", recurring: "예: 주간 실적 집계", note: "예: 다음 주 할 일 정리 (제목은 비워도 됩니다)" };
// 입력줄을 다시 만들 때: 쓰는 기능·메모 종류가 바뀌었는지
const qaSig = () => JSON.stringify([state.data.settings.modules || null, state.data.settings.noteKinds || null]);
let qa = null;
function recentDepts(n = 6) {
  const seen = [];
  const push = (d) => { d = (d || "").trim(); if (d && !seen.includes(d)) seen.push(d); };
  state.data.tasks.filter((t) => t.type === "adhoc" && !t.deleted).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).forEach((t) => push(t.department));
  (state.data.settings.departments || []).forEach(push);
  return seen.slice(0, n);
}
function addBar(typeHint) {
  if (qa && qa.sig !== qaSig()) qa = null; // 설정에서 기능을 켜고 끄거나 메모 종류를 바꾸면 새로 만든다
  if (!qa) { qa = buildAddBar(); qa.sig = qaSig(); }
  if (typeHint && !qa.title.value.trim()) qa.setType(typeHint);
  qa.sync();
  return qa.el;
}
function buildAddBar() {
  // 기존 부품만 쓴다: 흰 카드 · 테두리 입력칸 · 버튼 묶음(fsegs) · [추가] 주요 버튼 · 요약 칩(sumchip)
  const form = el("form", { class: "qadd", attrs: { novalidate: "", "aria-label": "추가" } });
  const title = el("input", { class: "qa-title", attrs: { name: "title", type: "text", autocomplete: "off", enterkeyhint: "done", maxlength: "300", "aria-label": "추가할 내용" } });
  // 몇 개 중 하나 고르기 = 버튼 묶음(편집 창과 같은 모양)
  const segGroup = (name, opts, label, cls = "", def = opts[0][0]) => {
    const g = el("div", { class: "segs fsegs" + (cls ? " " + cls : ""), attrs: { role: "radiogroup", "aria-label": label } });
    opts.forEach(([v, l]) => g.append(el("label", { class: "seg" + (v === def ? " on" : "") },
      el("input", { attrs: { type: "radio", name, value: v, ...(v === def ? { checked: "" } : {}) } }), el("span", { text: l }))));
    g.set = (v) => g.querySelectorAll("input").forEach((x) => { x.checked = x.value === v; x.parentNode.classList.toggle("on", x.checked); });
    g.addEventListener("change", () => g.querySelectorAll("input").forEach((x) => x.parentNode.classList.toggle("on", x.checked)));
    g.value = () => (g.querySelector("input:checked") || {}).value;
    return g;
  };
  const wrap = (t, ...nodes) => el("span", { class: "qa-f", attrs: { "data-for": t } }, ...nodes);
  // 이름표가 붙는 버튼 묶음 줄(반복 업무의 주차·요일)
  const labeled = (t, label, node) => el("span", { class: "qa-f qa-row", attrs: { "data-for": t } }, el("span", { class: "qa-lbl", text: label }), node);
  // 주간 업무
  const dept = el("input", { class: "qa-in qa-dept", attrs: { name: "department", type: "text", autocomplete: "off", list: "qa-depts", placeholder: "요청부서", "aria-label": "요청부서" } });
  const deptList = el("datalist", { attrs: { id: "qa-depts" } });
  const due = dateField("dueDate", null, { label: "마감일 고르기" });
  due.input.placeholder = "마감일"; due.input.setAttribute("aria-label", "마감일"); due.input.classList.add("qa-in");
  // 마감 시간(v4.14): 시간 없음 + 07:00~22:00 30분 단위
  const dtime = el("select", { class: "qa-in qa-time", attrs: { name: "dueTime", "aria-label": "마감 시간" } });
  [["", "시간"], ...timeOptions().map((t) => [t, t])].forEach(([v, l]) => dtime.append(el("option", { attrs: { value: v }, text: l })));
  dtime.addEventListener("change", () => dtime.classList.toggle("empty", !dtime.value));
  dtime.classList.add("empty");
  // 프로젝트
  const target = dateField("targetDate", null, { label: "목표일 고르기" });
  target.input.placeholder = "목표일"; target.input.setAttribute("aria-label", "목표일"); target.input.classList.add("qa-in");
  // 반복 업무: 편집 창과 같은 버튼 묶음 — 주기 / (매월이면) 몇째 주 / 하는 요일(정하지 않아도 됨)
  const cycle = segGroup("cycle", [["daily", "매일"], ["weekly", "매주"], ["biweekly", "격주"], ["monthly", "매월"]], "주기", "", "weekly");
  const mweek = segGroup("monthlyWeek", [["1", "첫째"], ["2", "둘째"], ["3", "셋째"], ["4", "넷째"], ["last", "마지막"]], "매월 몇째 주");
  const wday = segGroup("weekday", [["", "미정"], ["mon", "월"], ["tue", "화"], ["wed", "수"], ["thu", "목"], ["fri", "금"]], "하는 요일");
  // 딸린 프로젝트(주간 업무·반복 업무, PROJECT-CONCEPT ①). 고를 프로젝트가 없으면 숨긴다
  const proj = el("select", { class: "qa-in qa-proj empty", attrs: { name: "projectId", "aria-label": "프로젝트" } });
  proj.addEventListener("change", () => proj.classList.toggle("empty", !proj.value));
  // 메모
  const kind = segGroup("kind", noteKinds(state.data).map((k) => [k.value, k.label]), "메모 종류");
  const ndate = el("select", { class: "qa-in", attrs: { name: "date", "aria-label": "메모 날짜" } });
  let ndateWeek = null;

  const typesOn = QA_TYPES.filter(([v]) => v === "adhoc" || isOn(state.data, v));
  const types = segGroup("type", typesOn, "추가할 종류", "qa-types");
  if (typesOn.length < 2) types.hidden = true; // 주간 업무만 쓰면 종류 고르기가 필요 없다
  const addBtn = el("button", { class: "tb pri qa-go", attrs: { type: "submit" }, text: "추가",
    // 누르는 순간 입력칸 포커스를 뺏지 않는다: 아이폰 키보드가 내려가며 화면이 밀리거나, 한글 조합을 끝내는 데
    // 첫 누름이 쓰여 두 번 눌러야 들어가던 문제를 막는다(최근 부서 칩과 같은 방식)
    on: { mousedown: (e) => e.preventDefault() } });
  // 왼쪽 +: 누르면 입력줄을 펼치고 커서를 놓는다. 펼쳐져 있으면 X로 돌아가 있고, 누르면 접는다(적던 글은 남긴다).
  // 키보드는 바로 옆 입력칸(펼치기)과 Esc(접기)가 같은 일을 하므로 Tab 순서에는 넣지 않는다
  const plus = el("button", { class: "qa-plus", attrs: { type: "button", tabindex: "-1", "aria-label": "입력줄 펼치기", "aria-expanded": "false" },
    on: { mousedown: (e) => e.preventDefault(), click: () => {
      if (!form.classList.contains("open")) { openBar(); if (pinnedBar()) title.focus({ preventScroll: true }); return; }
      if (form.contains(document.activeElement)) document.activeElement.blur();
      closeBar();
    } } }, icon("i-plus"));
  const chips = el("div", { class: "qa-chips", attrs: { role: "group", "aria-label": "최근 요청부서" } });
  const more = el("div", { class: "qa-more" },
    types,
    wrap("adhoc", dept, deptList), wrap("adhoc", due, dtime), wrap("adhoc recurring", proj),
    wrap("project", target),
    wrap("recurring", cycle), labeled("recurring", "몇째 주", mweek), labeled("recurring", "요일", wday),
    noteKindsShown(state.data) ? wrap("note", kind) : null, wrap("note", ndate));
  form.append(el("div", { class: "qa-main" }, plus, title, addBtn),
    el("div", { class: "qa-fold" }, el("div", {}, more, chips))); // 높이를 접었다 폈다 하려고 한 겹 감싼다

  let type = "adhoc";
  const api = { el: form, title };
  const showFields = () => {
    form.dataset.t = type;
    more.querySelectorAll(".qa-f").forEach((f) => { f.hidden = !f.dataset.for.split(" ").includes(type); });
    if (proj.options.length <= 1) proj.closest(".qa-f").hidden = true;
    if (type === "recurring") { mweek.closest(".qa-f").hidden = cycle.value() !== "monthly"; wday.closest(".qa-f").hidden = cycle.value() === "daily"; }
    setPh();
    types.set(type);
    chips.hidden = type !== "adhoc" || !chips.childElementCount;
  };
  api.setType = (t) => { if (typesOn.some(([v]) => v === t)) { type = t; showFields(); } };
  const drawChips = () => {
    chips.textContent = "";
    const cur = dept.value.trim(), list = recentDepts();
    if (list.length) chips.append(el("span", { class: "qa-chl", text: "최근 부서" }));
    list.forEach((d) => chips.append(el("button", { class: "sumchip qa-chip" + (d === cur ? " on" : ""), text: d,
      attrs: { type: "button", "aria-pressed": String(d === cur) },
      on: { mousedown: (e) => e.preventDefault(), // 입력칸 포커스(키보드)를 유지한다
            click: () => { dept.value = dept.value.trim() === d ? "" : d; drawChips(); refocus(); } } })));
    chips.hidden = type !== "adhoc" || !chips.childElementCount;
  };
  api.sync = () => {
    const wk = state.weekId || weekIdOf(state.today);
    if (ndateWeek !== wk) { // 보고 있는 주차의 월~일
      ndateWeek = wk;
      ndate.textContent = "";
      const d0 = defaultNoteDate();
      noteDateOptions(wk).forEach((o) => { const op = el("option", { attrs: { value: o.value }, text: o.label }); if (o.value === d0) op.selected = true; ndate.append(op); });
    }
    const keep = proj.value;
    proj.textContent = "";
    proj.append(el("option", { attrs: { value: "" }, text: "프로젝트" }));
    projectChoices(state.data).forEach((p) => proj.append(el("option", { attrs: { value: p.id }, text: p.title })));
    proj.value = [...proj.options].some((o) => o.value === keep) ? keep : "";
    proj.classList.toggle("empty", !proj.value);
    deptList.textContent = "";
    (state.data.settings.departments || []).forEach((d) => deptList.append(el("option", { attrs: { value: d } })));
    drawChips();
    showFields();
  };
  // 평소엔 입력칸 한 줄, 누르면 종류·칸이 펼쳐진다.
  // 접는 때는 "입력줄 밖을 눌렀거나 Tab으로 빠져나갔을 때"뿐이다. 아이폰·맥 Safari는 버튼 묶음(주기·요일)을
  // 눌러도 그 칸에 포커스를 주지 않아 포커스가 body로 빠지는데, 이것을 "밖으로 나갔다"로 보면
  // 주기를 고르는 순간 줄이 접혀 버린다. 그래서 마지막으로 누른 곳이 입력줄 안인지 함께 본다.
  let ptrIn = false, typing = false;
  // 종류·부서를 고른 뒤 입력칸으로 커서를 되돌린다. 아이폰은 쓰던 중이었을 때만(아니면 키보드가 불쑥 올라온다)
  const refocus = () => { if (pinnedBar() || typing) title.focus({ preventScroll: true }); };
  function setPh() { title.placeholder = form.classList.contains("open") ? QA_PH[type] : QA_PH_IDLE; }
  const setOpen = (on) => {
    form.classList.toggle("open", on);
    plus.setAttribute("aria-expanded", String(on));
    plus.setAttribute("aria-label", on ? "입력줄 접기" : "입력줄 펼치기");
    setPh();
  };
  const openBar = () => setOpen(true);
  const closeBar = () => setOpen(false);
  const maybeClose = () => {
    if (!form.isConnected || form.contains(document.activeElement) || state._menu || ptrIn) return;
    if (!title.value.trim()) closeBar();
  };
  api.open = () => { ptrIn = true; openBar(); }; // 커서 없이 열어도 밖을 누를 때까지 펼쳐 둔다
  form.addEventListener("pointerdown", () => { ptrIn = true; typing = document.activeElement === title; });
  form.addEventListener("keydown", () => { ptrIn = false; }); // Tab으로 빠져나가면 접히도록
  form.addEventListener("focusin", openBar);
  form.addEventListener("focusout", () => setTimeout(maybeClose, 150));
  // 버튼 묶음을 누른 뒤엔 포커스가 없으니 focusout이 다시 오지 않는다 — 밖을 누르면 여기서 접는다
  document.addEventListener("pointerdown", (e) => {
    if (form.contains(e.target)) return;
    ptrIn = false;
    if (form.classList.contains("open")) setTimeout(maybeClose, 150);
  }, true);
  types.addEventListener("change", () => { type = types.value(); showFields(); refocus(); });
  cycle.addEventListener("change", showFields);
  dept.addEventListener("input", drawChips);
  title.addEventListener("input", () => title.setCustomValidity(""));
  // 한글 조합 중 Enter: 브라우저는 첫 Enter를 글자 확정에만 써서 두 번 눌러야 했다 → 확정되면 바로 추가
  let composing = false, enterAfterCompose = false, lastAdd = 0;
  title.addEventListener("compositionstart", () => { composing = true; });
  title.addEventListener("compositionend", () => {
    composing = false;
    if (enterAfterCompose) { enterAfterCompose = false; setTimeout(() => form.requestSubmit(), 0); }
  });
  title.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !(e.isComposing || e.keyCode === 229)) return;
    e.preventDefault();
    if (composing) enterAfterCompose = true; else setTimeout(() => form.requestSubmit(), 0); // Safari는 조합이 먼저 끝난다
  });
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !state._menu) { e.preventDefault(); title.value = ""; closeBar(); document.activeElement.blur(); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (composing) { title.blur(); title.focus({ preventScroll: true }); } // 조합 중인 마지막 글자를 확정하고 읽는다
    const text = title.value.trim();
    if (!text && Date.now() - lastAdd < 800) return; // 같은 누름이 두 번 들어온 경우(방금 추가함) — 경고 없이 무시
    if (type === "note") {
      const pre = { kind: kind.value(), date: ndate.value, title: text };
      title.value = "";
      closeBar();
      openNoteEditor(null, pre); // 전체 편집기에서 바로 받아 적는다
      return;
    }
    if (!text) { title.setCustomValidity("추가할 내용을 입력하세요"); title.reportValidity(); title.focus(); return; }
    const v = { title: text };
    if (type === "adhoc") Object.assign(v, { department: dept.value, dueDate: normDate(due.input.value), dueTime: dtime.value || null });
    if (type === "project") v.targetDate = normDate(target.input.value);
    if (type === "recurring") Object.assign(v, { cycle: cycle.value(), monthlyWeek: mweek.value(), weekday: wday.value() });
    if ((type === "adhoc" || type === "recurring") && proj.value) v.projectId = proj.value;
    // 들어간 업무로 화면을 옮겨 형광펜으로 보여 준다(v4.10: 입력하러 맨 위로 올라왔으니, 넣은 자리를 찾아 준다).
    // PC·아이패드 가로는 입력줄이 위에 붙어 있어 커서를 그대로 두고 이어서 쓸 수 있다.
    // 아이폰·아이패드 세로는 키보드를 내리고 입력줄을 접는다(다시 쓰려면 오른쪽 아래 +).
    const pinned = pinnedBar();
    createTask(type, v, {}, { scroll: true });
    lastAdd = Date.now();
    // 같은 종류·부서로 이어서 넣기 쉽게: 내용과 날짜만 비운다
    title.value = ""; due.input.value = ""; target.input.value = ""; dtime.value = ""; dtime.classList.add("empty");
    if (pinned) { render(); title.focus({ preventScroll: true }); }
    else { title.blur(); closeBar(); render(); }
  });
  showFields();
  return api;
}
/** 입력줄이 위에 붙어 있는 폭(PC·아이패드 가로)인지 */
const pinnedBar = () => !isNarrow();
/**
 * 입력줄로 이동한다(아이폰 + 버튼, 빈 섹션 링크, 목록 화면, 단축키).
 * PC·아이패드 가로와 단축키(cursor)는 커서까지 놓는다. 아이폰·아이패드 세로는 맨 위로 올라간 뒤 펼치기만 한다:
 * 커서를 놓으면 키보드가 올라오면서 iOS가 스크롤을 도중에 끊는다(1.21.5).
 */
function focusAddBar(type, { cursor = false } = {}) {
  if (!(state.view === "week" || LIST_VIEWS[state.view])) setView("week");
  addBar(type);
  if (!qa.el.isConnected) render();
  stopGuard(); // 화면 위치를 붙잡아 두는 동작이 올라가는 스크롤과 다투지 않게
  if (cursor || pinnedBar()) {
    qa.open();
    qa.title.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
    return;
  }
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (reducedMotion() || window.scrollY <= 2) { window.scrollTo(0, 0); qa.open(); return; }
  window.scrollTo({ top: 0, behavior: "smooth" });
  let touched = false;
  const onTouch = () => { touched = true; };
  window.addEventListener("pointerdown", onTouch, { capture: true, once: true });
  const t0 = Date.now(), bar = qa;
  const timer = setInterval(() => {
    const late = Date.now() - t0 > 1200;
    if (window.scrollY > 2 && !late && !touched) return;
    clearInterval(timer);
    window.removeEventListener("pointerdown", onTouch, { capture: true });
    if (touched) return; // 올라가는 중에 화면을 만졌으면 그 뜻을 따른다
    if (late) window.scrollTo(0, 0); // 도중에 끊겼으면 마저 올라간다
    bar.open();
  }, 40);
}
/** 새 업무 만들기(입력줄·후속 업무 창 공통). 주간 업무는 "[부서] 내용 ~마감"을 풀어 쓴다(부서는 내용에 쓴 쪽, 마감은 날짜 칸이 우선). */
function createTask(type, v, extra = {}, { scroll = true } = {}) {
  const base = A.createTask(state.data, type, v, extra, actx()); // 내용에 쓴 [부서]는 칸보다 우선, ~마감은 날짜 칸이 비었을 때만
  const shown = (state.view === "week" && isVisible(base, state.weekId)) || (LIST_VIEWS[state.view] && LIST_VIEWS[state.view].type === type);
  if (shown) { state.flashId = base.id; state.flashScroll = scroll; unfoldFor(type); } // 들어간 자리를 잠깐 보여 준다(접혀 있으면 펼친다)
  toast(`${FORM_NAME[type]}를 추가했습니다`);
  return base;
}
const FORM_NAME = { project: "프로젝트", recurring: "반복 업무", adhoc: "주간 업무" };
/** 시트(또는 대화상자)로 여는 입력 화면. opts: buildForm 옵션 + heading, sub */
function openFormSheet(type, task, opts = {}) {
  const back = el("div", { class: "dlg-back fs-back" });
  const prevFocus = document.activeElement;
  const close = () => {
    if (!back.isConnected) return;
    back.remove();
    document.removeEventListener("keydown", onEsc, true);
    if (task) render(); // 편집은 자동 저장 — 닫을 때 화면에 반영
    if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
  };
  const onEsc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const form = buildForm(type, task, close, { ...opts, onDone: (t) => { close(); if (opts.onDone) opts.onDone(t); } });
  const heading = opts.heading || `${FORM_NAME[type]} ${task ? "편집" : "추가"}`;
  const box = el("div", { class: "dlg fsheet", attrs: { role: "dialog", "aria-modal": "true", "aria-label": heading } },
    el("div", { class: "fs-hd" },
      el("h3", { text: heading }),
      el("button", { class: "fs-x", attrs: { type: "button", "aria-label": "닫기" }, on: { click: close } }, icon("i-x"))),
    opts.sub ? el("p", { class: "dlg-sub", text: opts.sub }) : null,
    form);
  back.append(box);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onEsc, true);
  document.body.append(back);
  // 새로 쓸 때만 첫 칸에 커서(편집은 키보드가 화면을 가리지 않게 그대로 둔다)
  if (!task) (opts.focus ? form.querySelector(opts.focus) : form.querySelector(".tf-title"))?.focus();
  return close;
}
// opts: { prefill: { title }, extra: 새 업무에 더할 값(예: sourceNoteId), onDone: 저장 후 호출(새로 만든 업무를 넘긴다) }
function buildForm(type, task, onCancel, opts = {}) {
  const isEdit = !!task;
  const pre = opts.prefill || {};
  const form = el("form", { class: "addform tform", attrs: { "data-type": type } });
  const field = (label, node, cls = "") => el("label", { class: "ff" + (cls ? " " + cls : "") }, el("span", { class: "ffl", text: label }), node);
  const group = (label, node, cls = "") => el("div", { class: "ff" + (cls ? " " + cls : ""), attrs: { role: "group", "aria-label": label } }, el("span", { class: "ffl", text: label }), node);
  const inp = (name, attrs) => el("input", { attrs: { name, autocomplete: "off", ...attrs } });
  const sel = (name, opts, val) => {
    const s = el("select", { attrs: { name } });
    opts.forEach(([v, l]) => { const o = el("option", { attrs: { value: v }, text: l }); if (v === val) o.selected = true; s.append(o); });
    return s;
  };
  // 몇 개 중 하나: 라디오 버튼 묶음(form.elements[name].value 로 읽힌다)
  const choice = (name, opts, val) => {
    const box = el("div", { class: "segs fsegs" });
    opts.forEach(([v, l]) => box.append(el("label", { class: "seg" + (v === val ? " on" : "") },
      el("input", { attrs: { type: "radio", name, value: v, ...(v === val ? { checked: "" } : {}) } }), el("span", { text: l }))));
    box.addEventListener("change", () => box.querySelectorAll(".seg").forEach((s) => s.classList.toggle("on", s.querySelector("input").checked)));
    return box;
  };
  const TITLE = { project: "프로젝트명", recurring: "반복 업무명", adhoc: "업무 내용" }[type];
  const title = inp("title", { class: "tf-title", type: "text", required: "", placeholder: TITLE, "aria-label": TITLE, value: task ? task.title : (pre.title || "") });
  title.className = "tf-title";
  const fields = [];
  if (type === "project") {
    fields.push(field("목표일", dateField("targetDate", task && task.targetDate)));
    // 상태는 신규 등록 시 항상 '진행중' — 편집할 때만 바꿀 수 있게 한다.
    if (isEdit) fields.push(group("상태", choice("status", [["active", "진행중"], ["hold", "보류"], ["done", "완료"]], task.status), "wide"));
  } else if (type === "recurring") {
    const cyc0 = task ? task.cycle : "weekly";
    fields.push(group("주기", choice("cycle", [["daily", "매일"], ["weekly", "매주"], ["biweekly", "격주"], ["monthly", "매월"]], cyc0), "wide"));
    const mw = field("매월 몇째 주", sel("monthlyWeek", [["1", "첫째 주"], ["2", "둘째 주"], ["3", "셋째 주"], ["4", "넷째 주"], ["last", "마지막 주"]], (task && task.monthlyWeek) || "1"));
    mw.hidden = cyc0 !== "monthly";
    // 수행 요일(매일 외 주기): 보통 무슨 요일에 하는지
    const wd = group("수행 요일", choice("weekday", [["", "미정"], ["mon", "월"], ["tue", "화"], ["wed", "수"], ["thu", "목"], ["fri", "금"]], (task && task.weekday) || ""), "wide");
    wd.hidden = cyc0 === "daily";
    fields.push(mw, field("시작일", dateField("startDate", (task && task.startDate) || state.today)), wd);
    form.addEventListener("change", (e) => {
      if (e.target.name !== "cycle") return;
      mw.hidden = e.target.value !== "monthly"; wd.hidden = e.target.value === "daily";
    });
    if (isEdit) fields.push(group("상태", choice("status", [["active", "활성"], ["stopped", "중단"]], task.status), "wide"));
  } else if (type === "adhoc") {
    // 새로 쓸 때는 제목의 [부서]로 대신할 수 있어 저장할 때 확인한다
    fields.push(field("요청부서", inp("department", { type: "text", ...(isEdit ? { required: "" } : {}), list: "deptlist", placeholder: "예: 인사부", value: (task && task.department) || "" })));
    fields.push(field("마감일", dateField("dueDate", task && task.dueDate)));
    const t0 = (task && task.dueTime) || "";
    fields.push(field("마감 시간", sel("dueTime", [["", "시간 없음"], ...timeOptions(t0 || null).map((t) => [t, t])], t0)));
    // 신규 등록 시 상태는 '미착수' 고정, 편집할 때만 상태 변경
    if (isEdit) {
      fields.push(group("상태", choice("status", [["todo", "미착수"], ["doing", "진행중"], ["waiting", "회신 대기"], ["done", "완료"]], task.status), "wide"));
      const wf = field("대기 대상", inp("waitingFor", { type: "text", placeholder: "예: 여신심사부 자료 회신", value: task.waitingFor || "" }), "wide");
      wf.hidden = task.status !== "waiting" && !task.waitingFor;
      form.addEventListener("change", (e) => { if (e.target.name === "status" && e.target.value === "waiting") wf.hidden = false; });
      fields.push(wf);
    }
    const dl = el("datalist", { attrs: { id: "deptlist" } });
    (state.data.settings.departments || []).forEach((d) => dl.append(el("option", { attrs: { value: d } })));
    form.append(dl);
  }
  // 딸린 프로젝트(주간 업무·반복 업무). 프로젝트가 있으면 요청부서는 비워도 된다
  if (type === "adhoc" || type === "recurring") {
    const cur = task ? task.projectId || "" : opts.projectId || "";
    const choices = projectChoices(state.data, cur || null);
    if (choices.length || cur) {
      fields.push(field("프로젝트", sel("projectId", [["", "프로젝트 없음"], ...choices.map((p) => [p.id, p.title])], cur), "wide"));
      const syncReq = () => { const d = form.elements.department; if (d && isEdit) d.required = !form.elements.projectId.value; };
      form.addEventListener("change", (e) => { if (e.target.name === "projectId") syncReq(); });
      queueMicrotask(syncReq);
    }
  }
  const closeForm = () => (onCancel ? onCancel() : form.remove());
  let actions;
  if (isEdit) {
    // 편집은 다른 칸과 같이 자동 저장: 칸을 벗어나거나 고르는 즉시 저장되고, 버튼은 [닫기] 하나
    const saved = el("span", { class: "tf-saved", attrs: { role: "status", "aria-live": "polite" } });
    actions = el("div", { class: "tf-acts" }, saved,
      el("button", { class: "tb pri", attrs: { type: "button" }, text: "닫기", on: { click: closeForm } }));
    form.addEventListener("change", () => {
      if (!title.value.trim()) { saved.textContent = "이름이 비어 있어 저장하지 않았습니다"; return; }
      applyEdit(type, task, form);
      changed();
      saved.textContent = "✓ 저장됨";
      if (opts.onSaved) opts.onSaved(); // 상세 패널: 옆 목록에도 바로 반영(닫기 전에도)
    });
  } else {
    actions = el("div", { class: "tf-acts" },
      el("button", { class: "tb", attrs: { type: "button" }, text: "취소", on: { click: closeForm } }),
      el("button", { class: "tb pri", attrs: { type: "submit" }, text: "추가" }));
  }
  form.append(title, el("div", { class: "tf-grid" }, ...fields), actions);
  form.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeForm(); } });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (isEdit) { if (title.value.trim()) applyEdit(type, task, form); closeForm(); return; } // Enter = 저장하고 닫기
    submitForm(type, task, form, opts);
  });
  return form;
}
/** 편집 창의 값을 업무에 옮긴다(화면은 다시 그리지 않음 — 닫을 때 그린다) */
function applyEdit(type, task, form) {
  const f = form.elements;
  const patch = { title: f.title ? f.title.value : undefined };
  if (f.status) patch.status = f.status.value;
  if (type === "project") patch.targetDate = normDate(f.targetDate.value);
  if (type === "recurring") Object.assign(patch, { cycle: f.cycle.value, monthlyWeek: f.monthlyWeek.value, weekday: f.weekday.value, startDate: normDate(f.startDate.value) });
  if (type === "adhoc") {
    patch.department = f.department.value;
    const nd = normDate(f.dueDate.value);
    if (!(f.dueDate.value.trim() && !nd)) Object.assign(patch, { dueDate: nd, dueTime: f.dueTime ? f.dueTime.value || null : undefined }); // 읽지 못한 날짜는 그대로 둔다
    if (f.waitingFor) patch.waitingFor = f.waitingFor.value;
  }
  if (f.projectId) patch.projectId = f.projectId.value || null;
  A.updateTask(state.data, task, patch, actx());
  if (type === "adhoc" && !patch.dueDate && task.dueDate && task.title !== patch.title.trim()) { // 내용에 쓴 ~날짜를 마감으로 읽었다 → 칸에도 옮기고 알린다
    f.title.value = task.title;
    f.dueDate.value = task.dueDate;
    const tm = task.dueTime || "";
    if (f.dueTime) {
      if (![...f.dueTime.options].some((o) => o.value === tm)) f.dueTime.add(new Option(tm, tm));
      f.dueTime.value = tm;
    }
    toast(`내용에 쓴 날짜를 마감일에 넣었습니다 · ${dueText(task.dueDate, task.dueTime)}`);
  }
  if (type === "adhoc" && f.dueTime && !task.dueDate) f.dueTime.value = ""; // 마감일을 지우면 시간도 비운다
}
function submitForm(type, task, form, opts = {}) {
  const f = form.elements;
  let created = null;
  if (task && type !== "note") applyEdit(type, task, form);
  else if (task) A.updateNote(task, { kind: f.kind.value, date: normDate(f.date.value) || task.date, title: f.title.value.trim(), body: f.body.value });
  else if (type === "note") A.createNote(state.data, { date: normDate(f.date.value) || defaultNoteDate(), kind: f.kind.value, title: f.title.value, body: f.body.value }, actx());
  else {
    const v = { title: f.title.value.trim() };
    if (type === "project") v.targetDate = normDate(f.targetDate.value);
    if (type === "recurring") Object.assign(v, { cycle: f.cycle.value, monthlyWeek: f.monthlyWeek.value, weekday: f.weekday.value, startDate: normDate(f.startDate.value) });
    if (type === "adhoc") Object.assign(v, { department: f.department.value, dueDate: normDate(f.dueDate.value), dueTime: f.dueTime ? f.dueTime.value || null : null });
    if (f.projectId && f.projectId.value) v.projectId = f.projectId.value;
    created = createTask(type, v, opts.extra || {});
  }
  state.editingId = null;
  form.remove();
  render();
  if (opts.onDone) opts.onDone(created);
}

// ── 메모 연결 (업무↔메모, note.relatedTaskIds 한 곳에 저장. 4.5) ──
function linkedNotes(taskId) {
  return Object.values(state.data.notes)
    .filter((n) => !n.deleted && (n.relatedTaskIds || []).includes(taskId))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}
function noteLabel(n) { return `${md(n.date)} ${n.title || noteFallbackName(state.data, n.kind)}`; }
const TYPE_KO = { project: "프로젝트", recurring: "반복", adhoc: "주간" };
function toggleLinkData(note, taskId) { A.toggleNoteLink(note, taskId); }
function openMemoPicker(task) {
  openLinkPicker({ kind: "note", title: "관련 메모 연결", sub: task.title,
    isLinked: (id) => (state.data.notes[id].relatedTaskIds || []).includes(task.id),
    toggle: (id) => toggleLinkData(state.data.notes[id], task.id) });
}
function openTaskPicker(note) {
  openLinkPicker({ kind: "task", title: "관련 업무 연결", sub: note.title || noteLabel(note),
    isLinked: (id) => (note.relatedTaskIds || []).includes(id),
    toggle: (id) => toggleLinkData(note, id) });
}

// ── ⋯ 행 메뉴 ──
function closeMenu() {
  if (!state._menu) return;
  const m = state._menu;
  state._menu = null;
  document.removeEventListener("mousedown", m._onDoc, true);
  m.remove();
  if (m._onClose) m._onClose(); // 고르지 않고 닫힌 경우(선택 메뉴는 null로 끝난다)
}
// 펼친 메뉴(⋯·주차·더보기)는 Esc로 닫고 누른 버튼으로 포커스를 돌려준다.
// 메뉴는 화면 고정 위치라, 창 크기가 바뀌거나 화면이 스크롤되면 버튼과 어긋나므로 닫는다.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !state._menu) return;
  e.preventDefault(); e.stopImmediatePropagation(); // 아래 깔린 입력 시트까지 닫히지 않게
  const a = state._menu._anchor;
  closeMenu();
  if (a && a.isConnected) a.focus({ preventScroll: true });
}, true);
window.addEventListener("resize", () => closeMenu());
window.addEventListener("scroll", () => closeMenu(), { passive: true });
function openRowMenu(btn, task) {
  closeMenu();
  const r = btn.getBoundingClientRect();
  const isNote = taskKind(task) === "note";
  const linkItem = isNote
    ? el("button", { class: "mi2", text: "업무 연결", on: { click: () => { closeMenu(); openTaskPicker(task); } } })
    : isOn(state.data, "note") ? el("button", { class: "mi2", text: "메모 연결", on: { click: () => { closeMenu(); openMemoPicker(task); } } }) : null;
  const menu = el("div", { class: "rowmenu" },
    el("button", { class: "mi2", text: "편집", on: { click: () => { closeMenu(); openEdit(task); } } }),
    linkItem,
    el("button", { class: "mi2 danger", text: "삭제", on: { click: () => { closeMenu(); deleteTask(task); } } }));
  menu.style.position = "fixed";
  menu.style.top = (r.bottom + 4) + "px";
  menu.style.left = Math.max(8, Math.min(r.right - 150, window.innerWidth - 158)) + "px";
  document.body.append(menu);
  state._menu = menu;
  menu._anchor = btn;
  const onDoc = (e) => { if (!menu.contains(e.target)) closeMenu(); };
  menu._onDoc = onDoc;
  setTimeout(() => document.addEventListener("mousedown", onDoc, true), 0);
}
async function deleteTask(task) {
  const isNote = taskKind(task) === "note";
  const name = task.title || (isNote ? "제목 없는 메모" : "이 업무");
  const canFinish = !isNote && !(task.type === "recurring" ? task.status === "stopped" : task.status === "done");
  const finishLabel = task.type === "recurring" ? "중단 처리" : "완료 처리";
  const actions = [{ label: "취소", value: null }];
  if (canFinish) actions.push({ label: finishLabel, value: "finish" });
  actions.push({ label: "삭제", value: "delete", danger: true });
  const v = await dialog({
    title: isNote ? "메모를 삭제할까요?" : "업무를 삭제할까요?",
    body: isNote ? `'${name}'\n후속 업무는 그대로 남고, 출처 표시만 사라집니다.`
      : `'${name}'\n모든 주차의 기록이 함께 지워집니다. 기록을 남기려면 ${finishLabel}를 하세요.`,
    actions, dismissValue: null,
  });
  if (v === "finish") {
    const before = structuredClone(task);
    A.setStatus(task, task.type === "recurring" ? "stopped" : "done", actx());
    state.animateTaskId = task.id;
    render();
    offerUndo(task, before, `${finishLabel}했습니다`);
    return;
  }
  if (v !== "delete") return;
  if (isNote) A.deleteNote(task); else A.deleteTask(task);
  if (state.detailId === task.id) closePanel();
  render();
  toast(isNote ? "메모를 삭제했습니다" : "삭제했습니다", { action: { label: "되돌리기", onClick: () => {
    A.restoreTask(task); render(); toast("되돌렸습니다");
  } } });
}

// ── 전체 렌더 ──
// 새 화면을 다 만든 뒤 한 번에 바꿔 끼운다. 중간에 본문이 비는 순간이 없어야
// 아이폰 Safari에서 문서 높이가 잠깐 줄며 스크롤이 맨 위로 튕기지 않는다.
// ── 화면 위치 고정 ──
// 다시 그릴 때 화면 맨 위에 걸친 묶음(오늘·프로젝트·주간 업무 등)이 같은 높이에 있도록 맞춘다.
// 그 위 내용의 높이가 바뀌어도(예: '오늘'에서 한 줄 빠짐) 보고 있던 곳이 튀지 않는다.
// 아이패드·아이폰 Safari는 브라우저가 이 보정을 해 주지 않아, 그린 직후 화면이 위로 튀는 일이 있었다.
function anchorKey(n) {
  const sig = (x) => x.tagName + "." + (x.classList[0] || "") + "#" + (x.dataset.kind || "");
  let i = 0; for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (sig(p) === sig(n)) i++;
  return sig(n) + ":" + i;
}
function topInset() {
  const hd = document.querySelector(".hd");
  if (!hd) return 0;
  const r = hd.getBoundingClientRect();
  return r.bottom > 0 && r.top <= 0 + 1 ? r.bottom : 0;
}
function captureAnchor(main) {
  if (window.scrollY <= 0) return null; // 맨 위면 맨 위 그대로
  const line = topInset();
  for (const n of main.children) {
    const pos = getComputedStyle(n).position;
    if (pos === "sticky" || pos === "fixed") continue;
    const r = n.getBoundingClientRect();
    if (r.bottom > line + 1) return { key: anchorKey(n), top: r.top };
  }
  return null;
}
function findAnchor(main, a) {
  for (const n of main.children) if (anchorKey(n) === a.key) return n;
  return null;
}
function holdAnchor(main, a) {
  const n = findAnchor(main, a);
  if (!n) return;
  const dy = n.getBoundingClientRect().top - a.top;
  if (Math.abs(dy) > 0.5) window.scrollBy(0, dy);
}
// 그린 뒤 잠깐(1.5초) 사용자가 스크롤하지 않았는데 화면이 움직이면 되돌린다.
let guard = null;
function stopGuard() {
  if (!guard) return;
  cancelAnimationFrame(guard.raf);
  GUARD_EVENTS.forEach((e) => window.removeEventListener(e, stopGuard, true));
  guard = null;
}
const GUARD_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];
function guardAnchor(main, a) {
  stopGuard();
  if (!a) return;
  const until = performance.now() + 1500;
  GUARD_EVENTS.forEach((e) => window.addEventListener(e, stopGuard, { capture: true, passive: true }));
  const tick = () => {
    if (!guard) return;
    if (performance.now() > until) { stopGuard(); return; }
    holdAnchor(main, a);
    guard.raf = requestAnimationFrame(tick);
  };
  guard = { a, main, raf: requestAnimationFrame(tick) };
}
/** 일부러 스크롤한 직후(행 선택·필터 이동) 지금 위치를 새 기준으로 삼는다 */
function reanchor() {
  if (!guard) return;
  const n = findAnchor(guard.main, guard.a);
  if (n) guard.a.top = n.getBoundingClientRect().top;
}
let lastView = null;

// ── 색 테마 (설정 > 화면) ──
// 값은 동기화되는 설정(settings.color)에 두어 모든 기기가 같은 색을 쓴다. 이 기기에도 복사해 두면
// 다음에 열 때 js/color-boot.js가 화면을 그리기 전에 적용한다. 기본은 먹색(앱 아이콘 색, v4.10) — 고른 적이 없으면 먹색.
// CSS의 :root 값이 청록이라 청록만 data-color 속성을 두지 않는다.
// bar(상태바 색)는 css/app.css 테마의 --top-glow와, js/color-boot.js의 BAR와 같아야 한다.
const COLORS = [
  { id: "graphite", label: "먹색", fp: "#262523", sel: "#ECEAE5", bar: ["#E9E7E2", "#191918"] }, // 기본
  { id: "navy", label: "네이비", fp: "#1F3D78", sel: "#E6ECF8", bar: ["#E0E8F6", "#121A2A"] },
  { id: "teal", label: "청록", fp: "#008573", sel: "#E2F7F3", bar: ["#DDF6F1", "#141D1B"] },
];
let appliedColor = null;
function applyColor() {
  if (!state.data || !state.data.settings) return; // 불러오기 전엔 color-boot.js 값을 그대로 둔다
  const c = COLORS.find((x) => x.id === state.data.settings.color) || COLORS[0];
  if (appliedColor === c.id) return;
  appliedColor = c.id;
  const root = document.documentElement;
  if (c.id === "teal") root.removeAttribute("data-color"); else root.setAttribute("data-color", c.id);
  try { localStorage.setItem("worklog.color", c.id); } catch (_) {}
  // 상태바(theme-color)도 맨 위 배경빛에 맞춘다: [밝은 화면, 어두운 화면]
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => { m.content = c.bar[i] || c.bar[0]; });
}

function render() {
  closeMenu();
  applyColor();
  if (state.data && VIEW_MODULE[state.view] && !isOn(state.data, VIEW_MODULE[state.view])) state.view = "week";
  const main = document.getElementById("main");
  const y = window.scrollY;
  const anchor = lastView === state.view && !state.flashId ? captureAnchor(main) : null;
  lastView = state.view;
  document.body.classList.toggle("onboard", state.view === "start");
  updateSideMenu();
  renderSideSync();
  renderFab();
  renderTidy(); // 업무 매니저 [살펴보기]가 열려 있으면 새 상태로 다시 채운다(이번 주 화면이 아니면 닫는다)
  const swap = (...nodes) => {
    stopGuard();
    const qaFocus = qa && qa.el.contains(document.activeElement) ? document.activeElement : null;
    main.replaceChildren(...nodes.filter((n) => n !== "" && n != null));
    if (qaFocus && qaFocus.isConnected) qaFocus.focus({ preventScroll: true });
    if (window.scrollY !== y && !state.flashId) window.scrollTo(0, y);
    if (anchor) { holdAnchor(main, anchor); guardAnchor(main, anchor); }
  };
  if (state.view === "start") { swap(renderStart()); return; }
  if (state.view === "settings") { swap(renderSettings()); changed(); refreshNoteEditor(); renderDetail(); return; }
  if (state.view === "review") { swap(renderReview()); changed(); refreshNoteEditor(); renderDetail(); return; }
  if (state.view === "search") { swap(renderSearch()); changed(); refreshNoteEditor(); renderDetail(); return; }
  if (state.view === "report") { swap(renderReportView()); changed(); refreshNoteEditor(); renderDetail(); return; }
  if (LIST_VIEWS[state.view]) { swap(renderList(state.view)); state.animateTaskId = null; state.unstrikeTaskId = null; changed(); refreshNoteEditor(); renderDetail(); return; }
  swap(renderHeader(), ...renderBanners(), renderToday(), renderEmptyWeek(),
    isOn(state.data, "project") ? renderProjects() : "", isOn(state.data, "recurring") ? renderRecurring() : "",
    renderAdhoc(), isOn(state.data, "note") ? renderNotes() : "");
  renderDetail();
  state.animateTaskId = null; // 애니메이션은 이번 렌더 1회만
  state.unstrikeTaskId = null;
  changed();
  refreshNoteEditor();
  if (state.flashId) {
    const fe = main.querySelector(`[data-tid="${CSS.escape(state.flashId)}"],[data-nid="${CSS.escape(state.flashId)}"]`);
    state.flashId = null;
    // 입력줄에서 추가했으면 화면을 옮기지 않는다(이어서 입력할 수 있게) — 들어간 자리는 강조만
    if (fe) {
      const move = state.flashScroll !== false;
      const smooth = move && !reducedMotion();
      if (move) fe.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
      // 부드럽게 옮길 땐 도착한 뒤에 형광펜을 긋는다
      const hl = () => { fe.classList.add("flash"); setTimeout(() => fe.classList.remove("flash"), 2200); };
      if (smooth) setTimeout(hl, 380); else hl();
    }
    state.flashScroll = true;
  }
  if (state.focusId) {
    const fe = main.querySelector(`[data-tid="${CSS.escape(state.focusId)}"]`);
    // 테두리는 키보드(j/k)로 고를 때만. 마우스로 누른 행은 펼침만 하고 테두리를 그리지 않는다.
    if (fe) { if (state.kbFocus) { fe.classList.add("focused"); fe.scrollIntoView({ block: "nearest" }); reanchor(); } }
    else state.focusId = null;
  }
  markSelected();
}
// 모든 화면 폭: 오른쪽 아래 둥근 [+] — 스크롤을 내린 곳에서도 눌러 맨 위 입력줄로 올라가 커서를 놓는다
function renderFab() {
  let fab = document.querySelector(".fab");
  if (!fab) {
    fab = el("button", { class: "fab", attrs: { type: "button", "aria-label": "업무 추가", title: "업무 추가" }, on: { click: () => focusAddBar() } }, icon("i-plus"));
    document.body.append(fab);
  }
  fab.hidden = !state.data || !(state.view === "week" || LIST_VIEWS[state.view]);
}

// ── 키보드 단축키 (11장 / pc-benchmark) ──
function taskById(id) { return state.data.tasks.find((t) => t.id === id); }
function focusableTids() { return [...document.querySelectorAll("#main [data-tid]")].filter((e) => e.offsetParent).map((e) => e.getAttribute("data-tid")); }
function moveFocus(delta) {
  const ids = focusableTids(); if (!ids.length) return;
  let i = ids.indexOf(state.focusId);
  i = i < 0 ? (delta > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + delta));
  state.focusId = ids[i]; state.kbFocus = true; render();
}
function weekNav(delta) {
  const idx = state.data.weeks.indexOf(state.weekId), ni = idx + delta;
  if (ni >= 0 && ni < state.data.weeks.length) { state.weekId = state.data.weeks[ni]; render(); }
}
function gotoThisWeek() {
  state.view = "week";
  const wk = weekIdOf(state.today);
  state.weekId = state.data.weeks.includes(wk) ? wk : state.data.weeks[state.data.weeks.length - 1];
  render();
}
const SECTION_TITLE = { project: "프로젝트", recurring: "반복 업무", adhoc: "주간 업무", note: "메모" };
function openAddInSection(type) { focusAddBar(type, { cursor: true }); } // 단축키·빠른 실행
function onKey(e) {
  const t = e.target;
  const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
    e.preventDefault(); document.querySelector(".palette-back") ? closePalette() : openPalette(); return;
  }
  if (typing || document.querySelector(".palette-back,.addform,.dlg-back,.modal-back")) return;
  if (state.view !== "week") return;
  switch (e.key) {
    case "/": e.preventDefault(); openPalette(); break;
    case "n": e.preventDefault(); openAddInSection("adhoc"); break;
    case "N": if (isOn(state.data, "project")) { e.preventDefault(); openAddInSection("project"); } break;
    case "r": case "R": if (isOn(state.data, "recurring")) { e.preventDefault(); openAddInSection("recurring"); } break;
    case "m": case "M": if (isOn(state.data, "note")) { e.preventDefault(); openAddInSection("note"); } break;
    case "[": e.preventDefault(); weekNav(-1); break;
    case "]": e.preventDefault(); weekNav(1); break;
    case "t": case "T": e.preventDefault(); gotoThisWeek(); break;
    case "j": e.preventDefault(); moveFocus(1); break;
    case "k": e.preventDefault(); moveFocus(-1); break;
    case "e": case "E": if (state.focusId) { e.preventDefault(); openEdit(taskById(state.focusId)); } break;
    case " ": { const tk = state.focusId && taskById(state.focusId); if (tk && (tk.type === "project" || tk.type === "adhoc")) { e.preventDefault(); toggleDone(tk); } break; }
    case "Enter": { const tk = state.focusId && taskById(state.focusId); if (tk) { e.preventDefault(); openDetail(tk.id); } break; }
    case "?": e.preventDefault(); openShortcutHelp(); break;
    case "Escape": if (state.focusId) { state.focusId = null; render(); } break;
  }
}
document.addEventListener("keydown", onKey);
// 키보드(j/k)로 고른 행 표시는 마우스·터치로 다른 곳을 누르면 지운다.
document.addEventListener("pointerdown", (e) => {
  if (!state.focusId) return;
  const row = e.target.closest && e.target.closest("[data-tid]");
  if (row && row.getAttribute("data-tid") === state.focusId) return;
  state.focusId = null;
  document.querySelectorAll("#main .focused").forEach((n) => n.classList.remove("focused"));
}, true);

// ── 빠른 실행 (⌘K / /) ──
/** 업무를 보여줄 주차: 지금 주차에 보이면 그대로, 아니면 보이는 생성 주차 중 가장 최근 */
function weekToShow(t) {
  if (state.weekId && isVisible(t, state.weekId)) return state.weekId;
  const ws = state.data.weeks.filter((w) => isVisible(t, w));
  return ws.length ? ws[ws.length - 1] : null;
}
/** 업무 위치로 이동해 잠시 강조. weekId를 주면 그 주차로 간다(검색 결과의 주차 기록). */
function focusTask(t, weekId) {
  state.view = "week";
  state.editingId = null;
  const w = weekId && state.data.weeks.includes(weekId) && isVisible(t, weekId) ? weekId : weekToShow(t);
  if (w) state.weekId = w;
  state.filter = { project: null, adhoc: null };
  state.focusId = null; // 키보드 선택 테두리는 남기지 않는다 — 잠깐 형광펜 강조만
  state.flashId = t.id;
  unfoldFor(t.type);
  render();
  window.scrollTo(0, window.scrollY);
}
function paletteItems(q) {
  let cmds = [
    { label: "새 주간 업무", icon: "i-list", run: () => openAddInSection("adhoc"), add: true },
    { label: "새 프로젝트", icon: "i-fold", run: () => openAddInSection("project"), add: true, mod: "project" },
    { label: "새 반복 업무", icon: "i-rep", run: () => openAddInSection("recurring"), add: true, mod: "recurring" },
    { label: "새 메모", icon: "i-pen", run: () => openAddInSection("note"), mod: "note" },
    { label: "이번 주로", icon: "i-cal", run: () => gotoThisWeek() },
    { label: "새 주차 만들기 (" + shortWeek(nextWeekToCreate()) + ")", icon: "i-cal", run: () => startNewWeek(nextWeekToCreate()) },
    { label: "검색 화면", icon: "i-srch", run: () => setView("search") },
    { label: "프로젝트 목록", icon: "i-fold", run: () => setView("projects"), mod: "project" },
    { label: "반복 업무 목록", icon: "i-rep", run: () => setView("recurring"), mod: "recurring" },
    { label: "주간 업무 목록", icon: "i-cbx", run: () => setView("adhoc") },
    { label: "메모 목록", icon: "i-doc", run: () => setView("notes"), mod: "note" },
    { label: "완료·중단한 업무", icon: "i-cir", run: () => setView("done") },
    { label: "보고서", icon: "i-copy", run: () => setView("report"), mod: "report" },
    { label: "설정", icon: "i-gear", run: () => setView("settings") },
    { label: "백업 파일로 내보내기", icon: "i-down", run: () => C.exportJson(state.data) },
  ];
  cmds = cmds.filter((c) => (!c.mod || isOn(state.data, c.mod)) && (!c.add || state.view === "week"));
  if (!q) {
    const weeks = state.data.weeks.slice().reverse().map((w) => ({ label: weekLabel(w), hint: w === state.weekId ? "현재" : "주차 이동", icon: "i-cal", run: () => { state.view = "week"; state.weekId = w; render(); } }));
    return [{ title: "실행", items: cmds }, { title: "주차", items: weeks }];
  }
  const lq = q.toLowerCase();
  const cmdMatch = cmds.filter((c) => c.label.toLowerCase().includes(lq));
  const res = search(state.data, { keyword: q }).slice(0, 8).map((r) => {
    if (r.kind === "note") { const n = r.item; return { label: noteLabel(n), hint: "메모", icon: "i-doc", run: () => openEdit(n) }; }
    const tk = r.item; return { label: `[${TYPE_KO[tk.type]}] ${tk.title}`, hint: "업무로 이동", icon: "i-cbx", run: () => focusTask(tk) };
  });
  res.push({ label: `'${q}' 전체 검색 결과 보기`, hint: "검색 화면", icon: "i-srch", run: () => openSearch(q) });
  return [{ title: "명령", items: cmdMatch }, { title: "검색 결과", items: res }];
}
function openPalette() {
  closeMenu();
  if (document.querySelector(".palette-back")) return;
  const input = el("input", { class: "pq", attrs: { type: "text", placeholder: "빠른 실행 또는 검색…", autocomplete: "off", "aria-label": "빠른 실행" } });
  const list = el("div", { class: "plist" });
  const box = el("div", { class: "palette" }, el("div", { class: "pqwrap" }, icon("i-srch"), input), list);
  const back = el("div", { class: "palette-back", on: { mousedown: (e) => { if (e.target === back) closePalette(); } } }, box);
  document.body.append(back);
  let flat = [], sel = 0;
  function build() {
    list.textContent = "";
    const groups = paletteItems(input.value.trim());
    flat = [];
    groups.forEach((g) => {
      if (!g.items.length) return;
      list.append(el("div", { class: "pgroup", text: g.title }));
      g.items.forEach((it) => {
        const myIdx = flat.length; flat.push(it);
        list.append(el("div", { class: "pitem", attrs: { "data-i": myIdx },
          on: { click: () => run(it), mousemove: () => { if (sel !== myIdx) { sel = myIdx; paint(); } } } },
          it.icon ? icon(it.icon) : null, el("span", { class: "pil", text: it.label }), it.hint ? el("span", { class: "phint", text: it.hint }) : null));
      });
    });
    if (sel >= flat.length) sel = Math.max(0, flat.length - 1);
    paint();
  }
  function paint() { [...list.querySelectorAll(".pitem")].forEach((r, i) => r.classList.toggle("sel", i === sel)); const s = list.querySelector(".pitem.sel"); if (s) s.scrollIntoView({ block: "nearest" }); }
  function run(it) { closePalette(); it.run(); }
  input.addEventListener("input", () => { sel = 0; build(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(flat.length - 1, sel + 1); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paint(); }
    else if (e.key === "Enter") { e.preventDefault(); if (flat[sel]) run(flat[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  });
  build(); input.focus();
}
function closePalette() { const b = document.querySelector(".palette-back"); if (b) b.remove(); }
function openShortcutHelp() {
  if (document.querySelector(".palette-back")) return;
  const on = (m) => isOn(state.data, m);
  const rows = [
    ["⌘K / /", "빠른 실행"], ["N", "새 주간 업무"], on("project") && ["Shift+N", "새 프로젝트"], on("recurring") && ["R", "새 반복 업무"],
    on("note") && ["M", "새 메모"], ["[ ]", "이전/다음 주차"], ["T", "이번 주"], ["J / K", "업무 이동"],
    ["E", "편집"], ["Space", "완료/완료 취소"], ["Enter", "펼치기"], ["Esc", "닫기/해제"],
  ].filter(Boolean);
  const list = el("div", { class: "plist" });
  rows.forEach(([k, d]) => list.append(el("div", { class: "pitem help" }, el("kbd", { text: k }), el("span", { class: "pil", text: d }))));
  const box = el("div", { class: "palette" }, el("div", { class: "pqwrap phelphd" }, el("b", { text: "키보드 단축키" })), list);
  const back = el("div", { class: "palette-back", on: { mousedown: (e) => { if (e.target === back) back.remove(); } } }, box);
  document.body.append(back);
  const onEsc = (e) => { if (e.key === "Escape") { back.remove(); document.removeEventListener("keydown", onEsc); } };
  document.addEventListener("keydown", onEsc);
}


// ═══════════ 저장·동기화 연결 (Phase 4) ═══════════

// ── 변경 감지 → 저장 ──
// 화면 조작은 state.data를 직접 바꾼다. 렌더·편집 종료 때 직렬화 결과를 비교해 바뀌었으면 저장한다.
let lastJson = "";
function changed() {
  if (!state.data || !C.ctl.engine || C.ctl.mode === "sample") return;
  const j = JSON.stringify(state.data);
  if (j === lastJson) return;
  C.commit();
  lastJson = JSON.stringify(state.data);
}
function adopt(data) { state.data = data; lastJson = JSON.stringify(data); }

/** 원격 변경을 지금 화면에 적용해도 되는지. 입력 중이면 미룬다. */
function canApply() {
  const a = document.activeElement;
  // 메모 편집기: 입력이 10초 멈추면 동기화(그 메모는 덮어쓰지 않고 닫을 때 확인) — 8.4·8.6
  if (a && a.closest && a.closest(".ne-panel")) return noteEditorCanApply();
  if (a && a !== document.body) {
    if (a.tagName === "TEXTAREA" || a.tagName === "SELECT") return false;
    if (a.tagName === "INPUT" && !["checkbox", "radio", "button"].includes(a.type)) {
      const harmless = a.classList.contains("pq");
      if (!harmless) return false;
    }
  }
  if (document.querySelector(".addform,.modal-back,.dlg-back") || state._menu) return false;
  return true;
}

function pickWeek() {
  const weeks = state.data.weeks;
  const tw = weekIdOf(state.today);
  if (!state.weekId || !weeks.includes(state.weekId)) state.weekId = weeks.includes(tw) ? tw : weeks[weeks.length - 1];
}

C.setHooks({
  canApply,
  onData: (d) => {
    noteEditorRemote(d);
    adopt(d);
    pickWeek();
    if (state.view !== "start") render();
    else if (googleStartPending && C.ctl.mode === "gdrive") finishStart(); // 드라이브 기록이 들어왔다 = 시작 완료
  },
  onStatus: () => refreshPills(),
  onReset: () => { state.data = null; state.weekId = null; state.view = "start"; render(); },
});

// ── 화면 전환 ──
function setView(v) {
  state.view = v;
  state.editingId = null;
  render();
  window.scrollTo(0, 0);
}
function openSearch(keyword) {
  if (keyword != null) app.searchKeyword = keyword;
  setView("search");
}
function updateSideMenu() {
  document.querySelectorAll(".side .mi[data-view]").forEach((b) => {
    b.classList.toggle("on", b.dataset.view === state.view);
    const m = VIEW_MODULE[b.dataset.view];
    if (state.data) b.hidden = !!m && !isOn(state.data, m); // 끈 기능의 메뉴는 숨긴다(1.18.0)
  });
}
function wireSideMenu() {
  document.querySelectorAll(".side .mi[data-view]").forEach((b) => b.addEventListener("click", () => {
    const v = b.dataset.view;
    closeNav();
    if (!state.data) return;
    if (v === "week") { state.view = "week"; gotoThisWeek(); }
    else setView(v);
  }));
}
// ☰ 메뉴(사이드바가 없는 폭): 사이드바를 왼쪽에서 밀어 넣는다. 검색창에 포커스를 주지 않는다.
function openNav() {
  if (document.body.classList.contains("nav-open")) { closeNav(); return; }
  closeMenu();
  const back = el("div", { class: "nav-back", on: { click: closeNav } });
  document.body.append(back);
  document.body.classList.add("nav-open");
  document.querySelectorAll(".menu-btn").forEach((b) => b.setAttribute("aria-expanded", "true"));
  document.addEventListener("keydown", navKey, true);
  // 화면이 그려진 뒤 클래스를 붙여야 미끄러지는 효과가 난다
  requestAnimationFrame(() => back.classList.add("on"));
}
function closeNav() {
  if (!document.body.classList.contains("nav-open")) return;
  document.body.classList.remove("nav-open");
  document.querySelectorAll(".menu-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
  document.removeEventListener("keydown", navKey, true);
  document.querySelectorAll(".nav-back").forEach((b) => { b.classList.remove("on"); setTimeout(() => b.remove(), 220); });
}
function navKey(e) { if (e.key === "Escape") { e.stopPropagation(); closeNav(); } }

// ── 동기화 상태 표시 (7.1) ──
function fillPill(node) {
  node.textContent = "";
  const L = C.syncLabel();
  node.append(el("button", { class: "sync-t " + (L.tone || ""), text: L.text, attrs: { type: "button", title: "동기화 상태 자세히" },
    on: { click: () => { if (C.ctl.status.kind === "auth" && !L.reconnect) return; /* 첫 탭 자동 연결이 처리 */ showSyncInfo(); } } }));
  if (L.reconnect) {
    node.append(el("button", { class: "sync-re", text: "Google 다시 연결", attrs: { type: "button", "data-auth": "" },
      on: { click: () => C.reconnect() } }));
  }
}
function syncPill() { const n = el("span", { class: "sync-pill" }); fillPill(n); return n; }
function renderSideSync() {
  const n = document.getElementById("syncState");
  if (!n) return;
  n.className = "sync-pill side";
  if (!state.data) { n.textContent = ""; return; }
  fillPill(n);
}
function refreshPills() {
  document.querySelectorAll(".sync-pill").forEach((n) => (n.id === "syncState" ? renderSideSync() : fillPill(n)));
  const last = document.querySelector("[data-lastsync]");
  if (last) last.textContent = lastSyncText();
}
function lastSyncText() {
  const at = C.ctl.engine && C.ctl.engine.meta.lastSyncAt;
  return at ? fmtDateTime(at) : "아직 없음";
}
function fmtDateTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}
function showSyncInfo() {
  const ctl = C.ctl, s = ctl.status;
  if (ctl.mode === "sample") return dialog({ title: "샘플 둘러보기 중", body: "가상의 샘플입니다. 입력한 내용은 저장되지 않습니다." });
  if (s.kind === "error") {
    const actions = [{ label: "닫기", value: null }];
    if (s.reconnect) actions.push({ label: "다시 연결", value: true, primary: true, attrs: { "data-auth": "" }, onClick: () => C.reconnect({ consent: true }) });
    else if (ctl.mode === "gdrive") actions.push({ label: "다시 시도", value: true, primary: true, onClick: () => C.syncNow() });
    return dialog({ title: s.message || "동기화 오류", body: [s.help, s.detail ? el("p", { class: "small", text: "자세한 내용: " + s.detail }) : null].filter(Boolean), actions });
  }
  if (ctl.mode === "local") {
    return dialog({ title: "이 기기에만 저장 중", body: "기록은 이 브라우저에만 저장되고 다른 기기와 동기화되지 않습니다.\n다른 기기에서도 쓰려면 설정에서 Google 드라이브로 전환하세요.",
      actions: [{ label: "닫기", value: null }, { label: "설정 열기", value: true, primary: true, onClick: () => setView("settings") }] });
  }
  if (s.kind === "auth") {
    return dialog({ title: "Google 연결이 필요합니다", body: "연결이 끊겨 있는 동안에도 입력은 이 기기에 저장됩니다. 다시 연결하면 대기 중인 변경을 드라이브에 저장합니다.",
      actions: [{ label: "나중에", value: null }, { label: "Google 다시 연결", value: true, primary: true, attrs: { "data-auth": "" }, onClick: () => C.reconnect() }] });
  }
  return dialog({ title: "Google 드라이브 동기화",
    body: `계정: ${ctl.email || "-"}\n마지막 동기화: ${lastSyncText()}\n다른 기기의 변경은 앱을 열 때와 1분마다 확인합니다.`,
    actions: [{ label: "닫기", value: null }, { label: "지금 동기화", value: true, primary: true, onClick: () => C.syncNow() }] });
}

// ── 주차 만들기 ──
function nextWeekToCreate() {
  const w = state.data.weeks;
  return addWeeks(w[w.length - 1], 1);
}
function createWeek(weekId) {
  state.view = "week";
  if (!state.data.weeks.includes(weekId)) {
    addWeek(state.data, weekId, new Date().toISOString());
    state.weekId = weekId;
    render();
    C.snapshotNewWeek(weekId);
    toast(`${shortWeek(weekId)}를 만들었습니다`);
  } else { state.weekId = weekId; render(); }
}

// ── 안내 띠 ──
function banner(text, ...actions) {
  return el("div", { class: "banner", attrs: { role: "status" } }, el("span", { class: "btext", text }), ...actions);
}
function bbtn(label, fn, pri) { return el("button", { class: "tb sm" + (pri ? " pri" : ""), text: label, attrs: { type: "button" }, on: { click: fn } }); }
/**
 * 오늘(이번 주를 볼 때, 모든 화면 폭): 오늘 체크할 매일 업무, 오늘 하기로 한 반복 업무, 종료 예정일이 온 반복 업무,
 * 오늘 마감, 마감 초과, 내일(금요일엔 월요일) 종료 예정이거나 수행 요일인 반복 업무·마감인 주간 업무. 항목을 누르면 그 업무 상세가 열린다. 체크칸은 바로 누를 수 있다.
 */
function renderToday() {
  if (state.weekId !== weekIdOf(state.today)) return "";
  const dk = weekdayKey(state.today);
  const ag = todayAgenda(state.data, state.today); // 계산은 core/today.js (업무 매니저와 같은 함수)
  if (ag.leaveToday && ag.leaveToday.kind === "full") {
    // 휴가일(18.12): 목록 없이 한 줄만 — 매니저가 켜져 있으면 매니저 한 줄, 꺼져 있으면 안내
    const mgr = managerLine(ag);
    return el("section", { class: "today-sum", attrs: { "aria-label": "오늘 할 일" } },
      el("div", { class: "td-hd" }, el("h2", { text: "오늘" }), el("span", { class: "sm", text: `${md(state.today)} ${WD_KO[toDate(state.today).getDay()]}` })),
      el("div", { class: "td-leave" }, mgr || el("p", { class: "td-empty", text: "오늘은 휴가예요." }), illust("holiday", "sm")));
  }
  const items = [];
  const go = (t, text) => el("button", { class: "td-go", text, attrs: { type: "button" }, on: { click: () => openDetail(t.id) } });
  // 모든 줄이 같은 순서(1.21.4): [체크] [꼬리표] 업무명 … 주기·부서. 네모 = 반복 업무 수행, 동그라미 = 주간 업무 완료(아래 섹션과 같은 모양)
  const row = (t, mark, tag, cls, sub) => items.push(el("li", { class: "td-it" },
    mark || el("span", { class: "td-nomark", attrs: { "aria-hidden": "true" } }), // 지금 체크할 수 없는 줄도 자리는 맞춘다
    el("span", { class: "td-tag " + cls, text: tag }), go(t, t.title), sub ? el("span", { class: "td-sub", text: sub }) : null));
  const check = (t) => el("button", { class: "bx", attrs: { type: "button", "aria-label": `${t.title} 오늘 수행`, "aria-pressed": "false" },
    on: { click: () => (t.cycle === "daily" ? toggleDaily : toggleDoneDay)(t, dk) } });
  const checkOnce = (t) => (t.cycle === "daily" ? null : check(t)); // 매일 업무는 '오늘 예정' 줄에서 체크한다
  const endOf = (t) => state.data.entries[entryKey(t.id, ag.weekId)].endDate;
  ag.recurringDaily.forEach((t) => row(t, check(t), "오늘 예정", "now", cycleLabel(t)));
  // 매주·격주·매월 업무 중 수행 요일을 오늘로 정해 두고 이번 주에 아직 안 한 것
  ag.recurringToday.forEach((t) => row(t, check(t), "오늘 예정", "now", cycleLabel(t)));
  // 종료 예정일이 오늘이거나 지났는데 아직 안 한 반복 업무(수행 요일이 지나 미룬 업무). 체크하면 오늘 수행으로(1.15.2)
  ag.recurringEnd.forEach((t) => {
    const end = endOf(t), st = dueStatus(end, state.today), late = end < state.today;
    row(t, checkOnce(t), late ? (st ? st.label : "마감 초과") : "오늘 마감", late ? "seal" : "ct", cycleLabel(t));
  });
  // 지난주에서 이번 주로 미룬 반복 업무(1.21.9). 체크하면 미룬 그 주차의 수행으로 남는다
  const carry = (c, tag, cls) => row(c.task, el("button", { class: "bx", attrs: { type: "button", "aria-label": `${c.task.title} 오늘 수행`, "aria-pressed": "false" },
    on: { click: () => doCarried(c) } }), tag, cls, `${cycleLabel(c.task)} · ${carriedFrom(c)}`);
  ag.recurringCarry.forEach((c) => {
    const late = c.endDate < state.today, st = late ? dueStatus(c.endDate, state.today) : null;
    carry(c, late ? (st ? st.label : "마감 초과") : "오늘 마감", late ? "seal" : "ct");
  });
  const over = ag.overdueAll;
  // 회신 대기여도 마감이 왔으면 마감 꼬리표 그대로, 옆에 '회신 대기'를 붙인다(v4.14)
  const adhocItem = (t, tag, cls) => row(t, toggle(t, false), tag, cls, [t.status === "waiting" && "회신 대기", t.department].filter(Boolean).join(" · "));
  // 마감 시간이 있으면 "15:00 마감", 지났으면 "시간 초과"(v4.14)
  const nm = nowMin();
  ag.dueTodayAll.forEach((t) => {
    const late = t.dueTime && timeMin(t.dueTime) != null && nm >= timeMin(t.dueTime);
    adhocItem(t, late ? "시간 초과" : t.dueTime ? `${t.dueTime} 마감` : "오늘 마감", late ? "seal" : "ct");
  });
  over.slice(0, 3).forEach((t) => adhocItem(t, "마감 초과", "seal"));
  // 다음 근무일 마감 미리 보기: 내일(금요일엔 월요일) 종료 예정인 반복 업무(1.17.2), 마감인 주간 업무(1.17.1)
  // 공휴일·종일 휴가가 끼면 다음 근무일까지 여러 날이 나온다(1.21.10)
  const word = (d) => dayWord(state.today, d);
  ag.recurringNext.forEach((t) => row(t, checkOnce(t), `${word(endOf(t))} 마감`, "lt", cycleLabel(t)));
  ag.recurringCarryNext.forEach((c) => carry(c, `${word(c.endDate)} 마감`, "lt"));
  // 수행 요일이 내일(금요일엔 월요일)인 반복 업무(1.18.1). 이번 주 안이면 체크칸(누르면 오늘 수행)
  ag.recurringNextPlan.forEach(({ task: t, day }) => row(t, weekIdOf(day) === ag.weekId ? check(t) : null, `${word(day)} 예정`, "lt", cycleLabel(t)));
  ag.dueNextAll.forEach((t) => {
    const day = word(t.dueDate);
    adhocItem(t, t.dueTime ? `${day} ${t.dueTime}` : `${day} 마감`, "lt");
  });
  const mgr = managerLine(ag); // 업무 매니저 한 줄 (18장). 말투 '끔'이면 없음
  const box = el("section", { class: "today-sum", attrs: { "aria-label": "오늘 할 일" } },
    el("div", { class: "td-hd" }, el("h2", { text: "오늘" }), el("span", { class: "sm", text: `${md(state.today)} ${WD_KO[toDate(state.today).getDay()]}` })), mgr);
  if (!items.length) { if (!mgr) box.append(el("p", { class: "td-empty", text: "오늘 체크할 반복 업무나 마감 업무가 없습니다." })); return box; }
  box.append(el("ul", { class: "td-list" }, ...items));
  if (over.length > 3) box.append(el("button", { class: "td-more", text: `마감 초과 ${over.length - 3}건 더 보기`, attrs: { type: "button" },
    on: { click: () => { state.filter.adhoc = "overdue"; render(); stopGuard(); document.querySelector('section[data-kind="adhoc"]')?.scrollIntoView({ block: "start" }); } } }));
  return box;
}
function renderBanners() {
  const out = [];
  const mode = C.ctl.mode;
  if (mode === "sample") {
    out.push(banner("샘플로 둘러보는 중입니다. 입력한 내용은 저장되지 않습니다.", bbtn("샘플 닫고 처음 화면으로", () => C.endSample(), true)));
    return out;
  }
  if (!C.ctl.idbOk) {
    out.push(banner("이 브라우저에서는 기록을 저장할 수 없습니다(사생활 보호 모드 등). 창을 닫으면 입력이 사라지니 백업 파일로 내보내 두세요.",
      bbtn("백업 파일로 내보내기", () => C.exportJson(state.data), true)));
  }
  const tw = weekIdOf(state.today);
  const weeks = state.data.weeks;
  if (!weeks.includes(tw) && tw > weeks[weeks.length - 1]) {
    out.push(banner(`이번 주(${shortWeek(tw)})가 아직 없습니다.`, bbtn("이번 주 만들기", () => startNewWeek(tw), true)));
  }
  if (C.backupReminderDue(state.data)) {
    out.push(banner("이 기기에만 저장 중입니다. 브라우저 데이터를 지우면 기록이 사라질 수 있으니 백업 파일로 내보내 두세요.",
      bbtn("백업 파일로 내보내기", () => { C.exportJson(state.data); render(); }, true),
      bbtn("7일 동안 숨기기", () => C.snoozeBackupReminder().then(render))));
  }
  return out;
}

/** 버튼 아래에 떠 있는 메뉴(.rowmenu)를 연다. 바깥을 누르면 닫힌다. */
function menuAt(anchor, menu, width = 220) {
  closeMenu();
  const r = anchor.getBoundingClientRect();
  menu.style.position = "fixed";
  menu.style.top = (r.bottom + 4) + "px";
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) + "px";
  document.body.append(menu);
  // 아래 공간이 모자라면 버튼 위로 연다
  const h = menu.offsetHeight;
  if (r.bottom + 4 + h > window.innerHeight - 8) menu.style.top = Math.max(8, Math.min(r.top - 4 - h, window.innerHeight - 8 - h)) + "px";
  state._menu = menu;
  menu._anchor = anchor;
  const onDoc = (e) => { if (!menu.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  menu._onDoc = onDoc;
  setTimeout(() => document.addEventListener("mousedown", onDoc, true), 0);
  return menu;
}

/**
 * 작은 선택 메뉴: 몇 개 중 하나 고르기(상태 바꾸기 등). 지금 값에 ✓, 위아래 화살표로 이동.
 * items: [{ value, label, tone }] → Promise<고른 value | null(닫음)>
 */
function pickMenu(anchor, items, current, { width = 180, label = "", plain = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    const btns = items.map((it) => el("button", {
      class: "mi2 pick" + (it.value === current ? " on" : "") + (it.tone ? " t-" + it.tone : ""),
      attrs: { type: "button", role: "menuitemradio", "aria-checked": String(it.value === current) },
      on: { click: () => { finish(it.value); closeMenu(); } },
    }, plain ? null : el("i", { class: "pk-dot" }), el("span", { text: it.label }), it.value === current ? icon("i-check", "pk-ck") : null));
    const menu = el("div", { class: "rowmenu pickmenu" + (plain ? " plain" : ""), attrs: { role: "menu", "aria-label": label } }, ...btns);
    menu.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const i = btns.indexOf(document.activeElement);
      btns[(i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length].focus();
    });
    menuAt(anchor, menu, width);
    menu._onClose = () => finish(null);
    (btns.find((b) => b.classList.contains("on")) || btns[0]).focus({ preventScroll: true });
  });
}

// ── 보고서 (10장) — 화면은 ui/report-view.js ──
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("복사했습니다"); return; } catch (_) { /* 아래 대체 방법 */ }
  const ta = el("textarea", { style: "position:fixed;left:-9999px;top:0" });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (_) {}
  ta.remove();
  toast(ok ? "복사했습니다" : "복사하지 못했습니다. 미리보기에서 직접 선택해 복사하세요.");
}

// ── 첫 화면 (17.2 — 자세한 안내는 배포 준비 단계에서 보강) ──
function renderStart() {
  C.preloadGoogle();
  if (starting) {
    const msg = starting === "auth" ? ["Google 로그인 창에서 계정을 고르세요", "창이 보이지 않으면 브라우저의 팝업 차단을 확인하세요."]
      : ["Google 드라이브에서 기록을 불러오는 중…", "잠시만 기다리면 이번 주 화면이 열립니다."];
    return el("div", { class: "start" },
      illust(starting === "auth" ? "signIn" : "loading", "lg"),
      el("h1", { text: "WorkLog" }),
      el("div", { class: "start-wait", attrs: { role: "status", "aria-live": "polite" } },
        el("span", { class: "spin", attrs: { "aria-hidden": "true" } }),
        el("b", { text: msg[0] }), el("span", { text: msg[1] })),
      starting === "auth" ? el("button", { class: "link", text: "처음 화면으로", on: { click: () => { starting = null; googleStartPending = false; render(); } } }) : null);
  }
  return el("div", { class: "start" },
    illust("welcome", "lg"),
    el("h1", { text: "WorkLog" }),
    el("p", { class: "lead", text: "프로젝트 · 반복 업무 · 주간 업무를 주차별로 기록합니다. 새 주가 시작되면 진행 중인 일과 지난주에 끝내지 못한 일이 자동으로 이어집니다." }),
    el("div", { class: "start-choices" },
      el("button", { class: "choice pri", attrs: { type: "button", "data-auth": "" }, on: { click: () => onStartGoogle() } },
        el("b", { text: "Google 계정으로 시작" }),
        el("span", { text: "본인 Google 드라이브에 저장하고, 맥·PC·아이폰·아이패드에서 같은 기록을 씁니다. (권장)" })),
      el("button", { class: "choice", attrs: { type: "button" }, on: { click: () => onStartLocal() } },
        el("b", { text: "이 기기에만 저장하고 시작" }),
        el("span", { text: "로그인 없이 바로 씁니다. 다른 기기와 동기화되지 않고, 브라우저 데이터를 지우면 함께 사라질 수 있습니다." }))),
    el("div", { class: "start-note" },
      el("p", { text: "업무 기록은 본인의 Google 드라이브(또는 이 기기)에만 저장되며, 앱 운영자를 포함한 다른 사람은 볼 수 없습니다." }),
      el("p", { text: "회사 정보보호 지침에서 허용하는 범위의 내용만 입력하세요." }),
      el("p", {}, el("a", { attrs: { href: "privacy.html" }, text: "개인정보 처리 안내" }))),
    el("button", { class: "link", text: "샘플로 둘러보기", on: { click: () => onStartSample() } }));
}
function enterWeek() { state.view = "week"; state.weekId = null; pickWeek(); render(); }
// 처음 시작한 직후 사용 안내를 한 번 보여준다(17.2). 설정 > [사용 안내]에서 다시 볼 수 있다.
// Google 시작: 로그인 창 → 드라이브 읽기 동안 시작 화면에 진행 상태를 보이고(다시 누르지 않게),
// 기록이 들어오면 바로 이번 주 화면으로 간다. 권한을 다시 묻는 경우(다시 시도)도 같은 길로 들어온다.
let starting = null;        // 시작 화면에 보일 진행 단계: "auth"(로그인 창) | "load"(드라이브 읽는 중) | null
let googleStartPending = false; // [Google 계정으로 시작]을 누른 뒤 아직 화면을 열지 않음
function finishStart() {
  if (state.view !== "start") return;
  starting = null; googleStartPending = false;
  enterWeek();
  openGuide({ first: true });
}
function onStartGoogle() {
  if (starting) return;
  googleStartPending = true;
  const p = C.startGoogle({ onStep: (s) => { starting = s; if (state.view === "start") render(); } }); // 로그인 창은 누른 순간 열어야 한다
  starting = "auth"; render();
  p.then((ok) => {
    if (ok) finishStart();
    else if (state.view === "start") { starting = null; render(); } // 창을 닫았거나 실패 — 안내는 controller가 띄운다
  });
}
async function onStartLocal() { if (starting) return; adopt(await C.startLocal()); enterWeek(); openGuide({ first: true }); }
function onStartSample() { if (starting) return; adopt(C.startSample(SAMPLE_DATA)); enterWeek(); openGuide({ first: true }); }

// ── 설정 화면 (7.4) ──
function sbtn(label, fn, cls = "", attrs = {}) {
  return el("button", { class: "tb " + cls, text: label, attrs: { type: "button", ...attrs }, on: { click: fn } });
}
function setCard(title, ...kids) {
  return el("section", { class: "card setcard" }, el("div", { class: "st" }, el("h2", { text: title })), ...kids);
}
function setRow(label, ...kids) {
  return el("div", { class: "setrow" }, el("div", { class: "setlab", text: label }), el("div", { class: "setval" }, ...kids));
}
const desc = (text) => el("p", { class: "setdesc", text });
function touchSettings() { A.touchSettings(state.data.settings); }
function fullWeek(weekId) { const { year, month, nth } = thursdayInfo(weekId); return `${year}년 ${month}월 ${nth}주차`; }

function renderSettings() {
  const ctl = C.ctl;
  const out = [el("div", { class: "hd" },
    el("button", { class: "tb sq menu-btn", attrs: { "aria-label": "메뉴", type: "button" }, on: { click: () => openNav() } }, icon("i-menu")),
    el("div", { class: "ttl" }, el("h1", { text: "설정" })),
    el("div", { class: "tools" },
      sbtn("이번 주로 돌아가기", () => gotoThisWeek())))];

  // 저장 방식
  if (ctl.mode === "sample") {
    out.push(setCard("저장 방식", desc("샘플로 둘러보는 중입니다. 입력한 내용은 저장되지 않습니다."),
      el("div", { class: "setact" }, sbtn("샘플 닫고 처음 화면으로", () => C.endSample(), "pri"))));
  } else if (ctl.mode === "local") {
    C.preloadGoogle(); // 전환 버튼을 누르는 순간 바로 로그인 창을 열 수 있도록 미리 불러온다
    out.push(setCard("저장 방식",
      setRow("현재", el("b", { text: "이 기기에만 저장" })),
      desc("로그인 없이 이 브라우저에 저장합니다. 다른 기기와 동기화되지 않고, 브라우저 데이터를 지우면 기록이 사라질 수 있습니다."),
      el("div", { class: "setact" }, sbtn("Google 드라이브로 전환", () => C.switchToGoogle().then((ok) => { if (ok) render(); }), "pri", { "data-auth": "" }))));
  } else {
    out.push(setCard("저장 방식",
      setRow("현재", el("b", { text: "Google 드라이브 동기화" })),
      setRow("계정", ctl.email || "연결 전"),
      setRow("마지막 동기화", el("span", { text: lastSyncText(), attrs: { "data-lastsync": "" } })),
      setRow("상태", syncPill()),
      desc("같은 기록을 두 기기에서 거의 동시에 고치면 나중에 고친 쪽이 남습니다. 서로 다른 업무를 고친 경우에는 양쪽 변경이 모두 남습니다."),
      el("div", { class: "setact" },
        ...(ctl.engine?.meta.remoteMissing ? [sbtn("Google 다시 연결", () => C.reconnect(), "", { "data-auth": "" })] : [sbtn("지금 동기화", () => C.syncNow())]),
        sbtn("이 기기에만 저장으로 전환", () => C.switchToLocal().then((ok) => { if (ok) render(); })))));
  }

  // 베타 주소(/worklog-beta/): 같은 기록을 쓴다는 것을 분명히
  if (CHANNEL === "beta") out.push(setCard("베타 주소",
    desc("이 주소는 새 기능을 먼저 써 보는 베타입니다. 원래 WorkLog와 같은 Google 드라이브 기록을 함께 씁니다. 여기서 고치거나 지운 내용은 원래 앱에도 그대로 반영되고, '기록 완전 삭제'는 원래 앱의 기록까지 지웁니다.")));

  // 화면: 색 테마
  const curColor = (COLORS.find((x) => x.id === state.data.settings.color) || COLORS[0]).id;
  const swatches = el("div", { class: "swatches", attrs: { role: "radiogroup", "aria-label": "색 테마" } },
    ...COLORS.map((c) => {
      const r = el("input", { attrs: { type: "radio", name: "color", value: c.id } });
      r.checked = c.id === curColor;
      r.addEventListener("change", () => {
        state.data.settings.color = c.id; touchSettings(); changed(); applyColor(); render();
        toast(`${c.label} 테마로 바꿨습니다`);
      });
      const chip = el("span", { class: "sw-chip", attrs: { "aria-hidden": "true" } }, el("span", { class: "sw-fp" }));
      chip.style.setProperty("--sw-fp", c.fp); chip.style.setProperty("--sw-sel", c.sel);
      return el("label", { class: "swatch" + (c.id === curColor ? " on" : "") }, r, chip, el("span", { text: c.label }));
    }));
  out.push(setCard("화면", setRow("색 테마", swatches),
    desc("고른 색은 Google 드라이브로 연결된 다른 기기에도 똑같이 적용됩니다. 어두운 화면은 기기 설정을 따릅니다.")));
  out.push(modulesSettingsCard({ setCard, setRow, desc })); // 쓰는 기능(1.18.0)
  out.push(managerSettingsCard({ setCard, setRow, desc }));
  out.push(leaveSettingsCard({ setCard, desc })); // 휴가 일정(18.12)

  // 백업
  if (ctl.mode !== "sample") {
    const list = el("div", { class: "baklist" }, desc("백업 목록을 불러오는 중…"));
    loadBackupList(list);
    const lastExp = ctl.prefs.lastExportAt;
    out.push(setCard("백업",
      desc("매주 처음 열 때와 새 주차를 만들 때 전체 기록을 자동으로 백업하고, 최근 12개를 보관합니다."),
      list,
      el("div", { class: "setact" },
        sbtn("백업 파일로 내보내기", () => { C.exportJson(state.data); setTimeout(render, 50); }),
        sbtn("백업 파일 가져오기", () => C.importJson().then((ok) => { if (ok) render(); }))),
      el("p", { class: "setdesc small", text: lastExp ? `마지막 내보내기: ${fmtDateTime(lastExp)}` : "아직 백업 파일로 내보낸 적이 없습니다." })));
  }

  // 이 기기
  if (ctl.mode !== "sample") {
    const dev = el("input", { class: "setinput", attrs: { type: "text", value: ctl.device, maxlength: "20", "aria-label": "기기 이름" } });
    dev.addEventListener("change", () => { C.setDeviceName(dev.value).then(() => toast("기기 이름을 바꿨습니다")); });
    out.push(setCard("이 기기", setRow("기기 이름", dev), desc("어느 기기에서 마지막으로 고쳤는지 기록할 때 씁니다. 예: 맥북, 아이폰")));
  }

  // 요청부서 목록
  const depts = state.data.settings.departments || (state.data.settings.departments = []);
  const dl = el("div", { class: "deptlist" });
  if (!depts.length) dl.append(desc("등록된 요청부서가 없습니다. 아래에서 미리 추가하거나, 주간 업무를 등록하면 자동으로 추가됩니다."));
  // 미리 추가: 맨 위 칸에 이름을 쓰고 Enter 또는 [추가]. 추가 뒤에도 커서를 이 칸에 두어 이어서 입력한다
  const newDept = el("input", { class: "setinput dept-new", attrs: { type: "text", maxlength: "30", placeholder: "새 요청부서 이름", "aria-label": "새 요청부서 이름", enterkeyhint: "done", autocomplete: "off" } });
  // 받침에 맞는 조사(을/를, 은/는). 한글이 아니면 괄호로 둘 다
  const josa = (w, a, b) => { const c = w.charCodeAt(w.length - 1) - 0xAC00; return c >= 0 && c <= 11171 ? (c % 28 ? a : b) : `${a}(${b})`; };
  const addDept = () => {
    const v = newDept.value.trim().replace(/\s+/g, " ");
    if (!v) { newDept.focus(); return; }
    if (depts.includes(v)) { toast(`'${v}'${josa(v, "은", "는")} 이미 목록에 있습니다`); newDept.select(); return; }
    depts.unshift(v); touchSettings(); render(); toast(`'${v}'${josa(v, "을", "를")} 추가했습니다`);
    const again = document.querySelector(".dept-new");
    if (again) again.focus({ preventScroll: true });
  };
  newDept.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addDept(); } });
  dl.append(el("div", { class: "deptrow dept-add" }, newDept, sbtn("추가", addDept, "sm pri")));
  depts.forEach((d, i) => {
    const inp = el("input", { class: "setinput", attrs: { type: "text", value: d, "aria-label": "요청부서 이름" } });
    inp.addEventListener("change", () => { const v = inp.value.trim(); if (!v) { inp.value = d; return; } depts[i] = v; touchSettings(); render(); });
    dl.append(el("div", { class: "deptrow" }, inp,
      sbtn("삭제", () => { depts.splice(i, 1); touchSettings(); render(); }, "sm danger", { "aria-label": d + " 삭제" })));
  });
  // 주차 정리: 실수로 만든 빈 주차만 지울 수 있다(주차 메뉴에서 옮겨 옴)
  if (ctl.mode !== "sample") {
    const tw = weekIdOf(state.today);
    const empties = state.data.weeks.filter((w) => canDeleteWeek(state.data, w, tw).ok).reverse();
    out.push(setCard("주차 정리",
      desc("실수로 만든, 기록이 하나도 없는 주차만 지울 수 있습니다. 업무는 지워지지 않습니다."),
      empties.length
        ? el("div", { class: "wkclean" }, ...empties.map((w) => setRow(fullWeek(w), sbtn("삭제", () => deleteWeek(w), "danger"))))
        : desc("지울 수 있는 빈 주차가 없습니다.")));
  }
  out.push(setCard("요청부서 목록", desc("주간 업무를 등록할 때 자동완성과 최근 부서로 보여주는 목록입니다. 미리 추가해 둘 수 있고, 이름을 고치거나 지워도 이미 등록한 업무의 요청부서는 바뀌지 않습니다."), dl));

  // 보고용 복사
  const emoji = !!state.data.settings.reportEmoji;
  const radio = (val, label) => {
    const r = el("input", { attrs: { type: "radio", name: "remoji", value: val } });
    r.checked = (val === "emoji") === emoji;
    r.addEventListener("change", () => { state.data.settings.reportEmoji = val === "emoji"; touchSettings(); changed(); });
    return el("label", { class: "radio" }, r, label);
  };
  if (isOn(state.data, "report")) out.push(setCard("보고용 복사",
    setRow("신호등 표시", el("div", { class: "radios" }, radio("text", "텍스트 (정상)(주의)(지연)"), radio("emoji", "이모지 🟢🟡🔴"))),
    desc("사내 메일·메신저에서 이모지가 깨지면 텍스트를 쓰세요."),
    el("div", { class: "setact" }, sbtn("보고서 열기", () => setView("report")))));

  // 연결·데이터
  const item = (title, text, button) => el("div", { class: "setitem" }, el("div", {}, el("b", { text: title }), desc(text)), button);
  if (ctl.mode === "gdrive") {
    out.push(setCard("연결·기록",
      item("연결 해제", "이 기기에서 Google 연결을 끊고 이 기기의 기록 사본을 지웁니다. 드라이브의 기록은 그대로 남습니다.", sbtn("연결 해제", () => C.disconnect())),
      item("기록 완전 삭제", "드라이브의 기록과 백업, 이 기기의 기록을 모두 지웁니다. 되돌릴 수 없습니다.", sbtn("기록 완전 삭제", () => C.wipeAll(), "danger"))));
  } else if (ctl.mode === "local") {
    out.push(setCard("기록",
      item("이 기기 기록 삭제", "이 기기에 저장된 기록과 백업을 모두 지우고 첫 화면으로 돌아갑니다. 되돌릴 수 없습니다.", sbtn("기록 삭제", () => C.wipeAll(), "danger"))));
  }

  // 앱 정보
  out.push(setCard("앱 정보", setRow("버전", APP_VERSION + (CHANNEL === "beta" ? " (베타)" : "")),
    desc("업무 기록은 본인의 Google 드라이브(또는 이 기기)에만 저장되며, 앱 운영자를 포함한 다른 사람은 볼 수 없습니다."),
    el("div", { class: "setact" },
      sbtn("사용 안내", () => openGuide()),
      sbtn("변경 내역", () => openChangelog()),
      el("a", { class: "tb", attrs: { href: "privacy.html" }, text: "개인정보 처리 안내" }))));
  return el("div", { class: "settings" }, ...out);
}

async function loadBackupList(box) {
  try {
    const items = await C.listBackups();
    box.textContent = "";
    if (!items.length) { box.append(desc("아직 백업이 없습니다.")); return; }
    items.forEach((b) => {
      const info = snapshotInfo(`backup-${b.id}.json`);
      if (!info) return;
      const label = fullWeek(info.weekId) + (info.reason ? ` · ${SNAPSHOT_REASONS[info.reason] || "백업"}` : "");
      box.append(el("div", { class: "bakrow" },
        el("span", { class: "bakname", text: label }),
        el("span", { class: "bakat", text: b.savedAt ? fmtDateTime(b.savedAt) + " 저장" : "" }),
        sbtn("이 시점으로 복원", () => C.restoreBackup(b.id, label).then((ok) => { if (ok) render(); }), "sm")));
    });
  } catch (e) {
    box.textContent = "";
    box.append(desc(e && e.code === "auth" ? "Google에 연결하면 드라이브의 백업 목록이 보입니다." : "백업 목록을 불러오지 못했습니다. 인터넷 연결을 확인하세요."));
  }
}

// ── 변경 내역 (7.4 앱 정보, 17.4): 이번 버전에서 바뀐 점만 보여 준다(2026-12-16, 창이 너무 길어져서) ──
function openChangelog() {
  const c = CHANGELOG[0];
  const body = el("div", { class: "chg" },
    el("span", { class: "chg-d", text: `${c.date} 배포` }),
    el("ul", { class: "dlg-list" }, ...c.items.map((t) => el("li", { text: t }))));
  return dialog({ title: `${c.version} 변경 내역`, body, actions: [{ label: "닫기", value: null, primary: true }] });
}
// 업데이트로 버전이 바뀌었으면 한 번 알려 준다.
const SEEN_VERSION_KEY = lsKey("worklog.seenVersion"); // 마지막으로 연 앱 버전(개인 정보 아님)
function noticeUpdated() {
  let prev = null;
  try { prev = localStorage.getItem(SEEN_VERSION_KEY); localStorage.setItem(SEEN_VERSION_KEY, APP_VERSION); } catch { return; }
  if (prev && prev !== APP_VERSION) showBar(`${APP_VERSION} 버전으로 업데이트했습니다`, "변경 내역", () => openChangelog());
}

// ── 홈 화면 앱: 서비스 워커와 새 버전 안내 (11장) ──
function showBar(text, label, fn) {
  document.querySelector(".upbar")?.remove();
  const bar = el("div", { class: "upbar", attrs: { role: "status" } },
    el("span", { text }),
    el("button", { class: "tb sm pri", text: label, attrs: { type: "button" }, on: { click: () => { bar.remove(); fn(); } } }),
    el("button", { class: "upx", text: "✕", attrs: { type: "button", "aria-label": "닫기" }, on: { click: () => bar.remove() } }));
  document.body.append(bar);
}
function registerSW() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  let updating = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (updating) location.reload(); });
  const offer = (w) => showBar("새 버전이 있습니다", "새로고침", async () => {
    updating = true;
    try { await closeNoteEditorIfOpen(); await Promise.race([C.ctl.engine?.flush(), new Promise((r) => setTimeout(r, 3000))]); } catch { /* 저장은 다음 실행 때 이어서 */ }
    w.postMessage({ type: "SKIP_WAITING" });
  });
  navigator.serviceWorker.register("sw.js").then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) offer(w); });
    });
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
    setInterval(check, 60 * 60 * 1000);
  }).catch(() => { /* 지원하지 않는 환경: 홈 화면 앱 기능만 빠진다 */ });
}
async function closeNoteEditorIfOpen() {
  const m = await import("./ui/note-editor.js?v=95");
  if (m.noteEditorOpen()) await m.closeNoteEditor();
}

// ── 화면 모듈과 공유 (ui/app.js) ──
Object.assign(app, {
  state, C, APP_VERSION, DAYS, DAY_KO, KIND, ST, HEALTH, TYPE_KO,
  render, setView, changed, toast, dialog,
  shortWeek, fullWeek, struckText, strikeClass, statusBadge, healthBadge, dueEls, readList, makeEditable,
  cycleLabel, noteLabel, ensureEntry, getEntryAt: (taskId, weekId) => { const e = state.data.entries[entryKey(taskId, weekId)]; return e && !e.deleted ? e : undefined; },
  focusTask, weekToShow, openEdit, openAdd, openFormSheet, buildForm, deleteTask, gotoThisWeek, createWeek, nextWeekToCreate,
  openNoteEditor, openHistory, openSearch, startNewWeek, closeMenu, toggleLinkData, openPalette, openNav,
  rememberDept, normDate, dateInput, dateField, pickMenu, setDue, handleListEnter, autoGrow, sbtn, setRow, desc, menuAt,
  copyText, addBar, focusAddBar, openDetail, toggleDone, openDatePicker, dateCol, nowMin,
});

// ── 시작 ──
if (CHANNEL === "beta") { // 베타 주소 표시(탭 제목·사이드바)
  document.title = "WorkLog 베타";
  document.querySelector(".side .logo")?.append(el("span", { class: "beta-tag", text: "베타" }));
}
async function startApp() {
  wireSideMenu();
  let data = null;
  try { data = await C.boot(); }
  catch (e) {
    document.getElementById("main").append(el("div", { class: "start" },
      el("h1", { text: "기록을 불러오지 못했습니다" }), el("p", { class: "lead", text: (e && e.message) || String(e) })));
    return;
  }
  if (!data) { state.view = "start"; render(); return; }
  adopt(data);
  pickWeek();
  state.view = "week";
  render();
}
// 터치: 손가락이 닿은 행만 잠깐 옅게 켰다가 떼면 스르륵 끈다(스크롤하다 스친 행이 계속 켜져 있지 않게, v4.10).
// 마우스는 CSS :hover 그대로. 실제로 고른 행(상세가 열린 행)은 .open으로 남는다.
{
  let touched = null, offTimer = 0;
  const off = () => { clearTimeout(offTimer); const r = touched; offTimer = setTimeout(() => { r?.classList.remove("touch"); if (touched === r) touched = null; }, 120); };
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    const r = e.target.closest?.("#main .row[data-tid], #main .row[data-nid]");
    if (!r) return;
    if (touched && touched !== r) touched.classList.remove("touch");
    clearTimeout(offTimer); touched = r; r.classList.add("touch");
  }, { passive: true });
  ["pointerup", "pointercancel"].forEach((t) => document.addEventListener(t, (e) => { if (e.pointerType === "touch" && touched) off(); }, { passive: true }));
}
// 앱을 켜둔 채 날짜가 바뀌면 다시 계산 (3장)
let mgrTick = "";
function checkToday() {
  const t = todayStr();
  if (t !== state.today) {
    state.today = t;
    if (state.data && state.view === "week" && canApply()) render();
    return;
  }
  // 업무 매니저: 시간대가 바뀌거나 '이따 다시'가 끝나면 문구를 바꾼다(18.8)
  if (!state.data || state.view !== "week") return;
  // 오늘 마감 시간이 지나면 '시간 초과'로 바꿔 그린다(v4.14)
  const nm = nowMin();
  const late = state.data.tasks.filter((t) => t.type === "adhoc" && !t.deleted && t.status !== "done" && t.dueDate === state.today && t.dueTime && timeMin(t.dueTime) <= nm).length;
  const k = managerTick() + "|" + late;
  if (k !== mgrTick) { const first = !mgrTick; mgrTick = k; if (!first && canApply()) render(); }
}
setInterval(checkToday, 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkToday(); });
startApp();
registerSW();
noticeUpdated();

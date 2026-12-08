// 주간업무일지 — Phase 2 부트스트랩 + 주간 화면 렌더 (읽기+기본 조작).
import { SAMPLE_DATA } from "./sample-data.js";
import {
  weekLabel, weekDaysMonToFri, md, weekdayKey, todayStr, addWeeks, addDays, weekIdOf, thursdayInfo,
} from "./core/dates.js";
import {
  isVisible, dueStatus, isStruck, weekOrdinal, latestPriorEntry, entryKey, deferralCount, originalDue, recordDueChange,
} from "./core/rules.js";
import { search } from "./core/search.js";

const DAYS = ["mon", "tue", "wed", "thu", "fri"];
const DAY_KO = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금" };

// ── 상태 ──
const state = {
  data: SAMPLE_DATA,
  today: todayStr(),
  weekId: SAMPLE_DATA.weeks[SAMPLE_DATA.weeks.length - 1], // 가장 최근 생성 주차
  animateTaskId: null, // 방금 완료 처리해 취소선 애니메이션을 줄 업무 id (1회성)
  expanded: new Set(), // 펼쳐진 주간 업무 id
  editingId: null, // 현재 그 자리 편집 중인 업무 id
  focusId: null, // 키보드 j/k 로 선택된 업무 id
};
function cancelEdit() { state.editingId = null; render(); }
function shortWeek(weekId) { const { month, nth } = thursdayInfo(weekId); return `${month}월 ${nth}주차`; }

// 취소선 클래스: 완료 항목에만 "strike", 방금 완료한 항목에만 "anim" 추가
function strikeClass(taskId, isDone) {
  if (!isDone) return "";
  return "strike" + (state.animateTaskId === taskId ? " anim" : "");
}
// 취소선이 텍스트 끝까지만 그어지도록 제목을 inline 스팬으로 감싼다.
function struckText(text, taskId, isDone) {
  return el("span", { class: strikeClass(taskId, isDone), text });
}

// ── DOM 헬퍼 (항상 textContent — innerHTML 금지) ──
function el(tag, opts, ...kids) {
  const n = document.createElement(tag);
  if (opts) {
    if (opts.class) n.className = opts.class;
    if (opts.text != null) n.textContent = opts.text;
    if (opts.style) n.setAttribute("style", opts.style);
    if (opts.attrs) for (const k in opts.attrs) n.setAttribute(k, opts.attrs[k]);
    if (opts.on) for (const k in opts.on) n.addEventListener(k, opts.on[k]);
  }
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    n.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return n;
}
function icon(id, cls) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "i" + (cls ? " " + cls : ""));
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}
const getEntry = (taskId) => state.data.entries[entryKey(taskId, state.weekId)];
const visibleTasks = (type) =>
  state.data.tasks.filter((t) => t.type === type && isVisible(t, state.weekId));

// ── 신호등 ──
const HEALTH = { green: ["정상", "bo"], yellow: ["주의", "bc"], red: ["지연", "bs"] };
function healthBadge(task) {
  if (task.status !== "active") return null; // 신호등은 진행중일 때만 (4.1)
  const e = getEntry(task.id);
  let val = e && e.health, carried = false;
  if (!val) {
    const prior = latestPriorEntry(state.data.entries, state.data.weeks, task.id, state.weekId, (x) => x.health);
    if (prior) { val = prior.entry.health; carried = true; }
  }
  if (!val || !HEALTH[val]) return null;
  const [label, cls] = HEALTH[val];
  return el("span", { class: "badge " + cls + (carried ? " faint" : "") }, label);
}

// ── 마감 표시 ──
function dueEls(dueDate, done) {
  const st = dueStatus(dueDate, state.today, { done });
  const box = el("span", { class: "due" + (st ? " " + st.tone : " muted") }, icon("i-cal"));
  if (!dueDate) { box.append("마감 미정"); return [box]; }
  box.append(md(dueDate));
  if (!st) return [box]; // 완료
  if (st.display === "text") { box.append(" · " + st.label); return [box]; }
  // badge 종류(금일/내일/월요일 마감)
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

  const [, range] = /\((.+)\)/.exec(weekLabel(state.weekId)) || [];
  const head = el("div", { class: "hd" },
    el("div", { class: "ttl" },
      el("h1", { text: weekLabel(state.weekId).split(" (")[0] }),
      el("span", { class: "range", text: range || "" })),
    el("div", { class: "tools" },
      el("button", { class: "tb sq menu-btn", attrs: { "aria-label": "메뉴" }, on: { click: () => openPalette() } }, icon("i-menu")),
      el("button", { class: "tb sq", attrs: { "aria-label": "달력" } }, icon("i-cal")),
      el("button", { class: "tb pri", on: { click: () => openAddInSection("note") } }, icon("i-pen"), "메모 쓰기"),
      el("button", { class: "tb", on: { click: () => gotoThisWeek() } }, "이번 주", icon("i-down", "")),
      el("button", { class: "tb search", attrs: { title: "명령 팔레트 (⌘K)" }, on: { click: () => openPalette() } }, icon("i-srch"), "검색")));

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
  days.append(nextBtn);
  return el("div", {}, head, el("div", { class: "band" }, days));
}

// 날짜 줄 상태 점 (매일 반복업무 기준)
function dateDot(dateStr, isToday) {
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

// ── 읽기 모드 텍스트(줄 앞 •) ──
function readList(text, placeholder) {
  if (!text || !text.trim()) return el("div", { class: "ph", text: placeholder });
  const ul = el("ul");
  text.split("\n").forEach((line) => {
    const clean = line.replace(/^-\s+/, "");
    ul.append(el("li", { text: clean || " " }));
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
    ta.addEventListener("blur", () => { if (ta._skipBlur) { ta._skipBlur = false; return; } set(ta.value); showRead(); });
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
    set: (v) => { const e = ensureEntry(taskId); e[field] = v; e.updatedAt = new Date().toISOString(); },
  };
}

// ── 섹션: 프로젝트 ──
function renderProjects() {
  const list = visibleTasks("project");
  const counts = { active: 0, yellow: 0, red: 0 };
  list.forEach((t) => { if (t.status === "active") counts.active++; const b = healthBadge(t); });
  const sec = sectionShell("i-fold", "프로젝트", projectSummary(list), "+ 프로젝트 추가", "project");
  if (list.length === 0) { sec.append(el("div", { class: "empty", text: "이번 주 등록된 프로젝트가 없습니다." })); return sec; }

  list.forEach((task) => {
    if (state.editingId === task.id) { sec.append(buildForm("project", task, cancelEdit)); return; }
    const e = getEntry(task.id) || {};
    const open = state.expanded.has(task.id);
    const prior = latestPriorEntry(state.data.entries, state.data.weeks, task.id, state.weekId,
      (x) => (x.progress || "").trim() || (x.nextPlan || "").trim());
    const info = el("div", { class: "pi" },
      toggle(task, task.status === "done"),
      el("div", { class: "pgrow" },
        el("div", { class: "pnline" },
          grip(task),
          el("div", { class: "pn" }, struckText(task.title, task.id, task.status === "done")),
          icon("i-down", "chev")),
        projMeta(task),
        el("div", { class: "plinks" },
          relatedCount(task) ? el("button", { class: "link", on: { click: () => toggleExpand(task.id) } }, "관련 메모 " + relatedCount(task)) : null,
          el("button", { class: "link" }, "이력"),
          rowActs(task))));

    const projEl = dragTarget(el("div", { class: "proj hoverable" + (open ? " open" : ""), attrs: { "data-tid": task.id },
      on: { click: (ev) => { if (ev.target.closest("button,textarea,.editable,a,.grip")) return; state.focusId = task.id; toggleExpand(task.id); } } }, info), task);

    if (open) {
      const prevCol = el("div", { class: "col prev" },
        el("div", { class: "ch3" }, el("i", { class: "dot" }), "지난주 진행"),
        readList(prior && prior.entry.progress, "지난주 기록 없음"));
      if (prior && prior.entry.nextPlan) prevCol.append(el("div", { class: "plan", text: "당시 계획" }), readList(prior.entry.nextPlan, ""));
      const nowCol = el("div", { class: "col current" },
        el("div", { class: "ch3 now" }, el("i", { class: "dot now" }), "이번 주"),
        makeEditable({ ...entryField(task.id, "progress"), placeholder: "이번 주 진행을 입력하세요", label: task.title + " — 이번 주 진행" }));
      const nextCol = el("div", { class: "col" },
        el("div", { class: "ch3" }, el("i", { class: "dot" }), "다음 주"),
        makeEditable({ ...entryField(task.id, "nextPlan"), placeholder: "차주 계획을 입력하세요", label: task.title + " — 차주 계획" }));
      projEl.append(prevCol, nowCol, nextCol, projExpand(task));
    }
    sec.append(projEl);
  });
  return sec;
}
function memoField(task, hint) {
  return makeEditable({
    get: () => task.memo || "",
    set: (v) => { task.memo = v; task.updatedAt = new Date().toISOString(); },
    placeholder: hint, label: task.title + " — 메모", boxed: true,
  });
}
function projExpand(task) {
  return el("div", { class: "pexp" },
    el("div", { class: "fieldblock" }, el("span", { class: "lab", text: "메모" }),
      memoField(task, "클릭해서 메모를 입력하세요 (프로젝트가 끝날 때까지 유지됩니다)")),
    relatedMemoBlock(task));
}
function projMeta(task) {
  const m = el("div", { class: "pm" });
  if (task.targetDate) {
    const st = dueStatus(task.targetDate, state.today, { done: task.status === "done" });
    m.append("목표 " + md(task.targetDate));
    if (st) m.append(el("span", { class: st.tone === "seal" ? "txt-seal" : st.tone === "caution" ? "txt-ct" : "" }, " · " + st.label));
  } else m.append("목표 없음");
  const hb = healthBadge(task);
  if (hb) m.append(hb);
  return m;
}
function projectSummary(list) {
  const parts = [];
  const active = list.filter((t) => t.status === "active").length;
  if (active) parts.push("진행 " + active);
  return parts.join(" · ");
}
function relatedCount(task) {
  return Object.values(state.data.notes).filter((n) => !n.deleted && (n.relatedTaskIds || []).includes(task.id)).length;
}

// ── 섹션: 반복업무 ──
function renderRecurring() {
  const list = visibleTasks("recurring");
  const doneCnt = list.filter((t) => isStruck(t, getEntry(t.id))).length;
  const sec = sectionShell("i-rep", "반복 업무", list.length ? `이번 주 ${doneCnt}/${list.length}` : "", "+ 반복 업무 추가", "recurring");
  if (list.length === 0) { sec.append(el("div", { class: "empty", text: "이번 주 해당하는 반복 업무가 없습니다." })); return sec; }

  const dates = weekDaysMonToFri(state.weekId);
  const head = el("div", { class: "rg rh" }, el("span", { text: "업무" }));
  dates.forEach((dt, i) => head.append(el("span", { class: "c" + (dt === state.today ? " tcol" : "") },
    el("b", { text: DAY_KO[DAYS[i]] }), el("small", { text: md(dt) }))));
  head.append(el("span", { text: "종료 예정" }), el("span", { text: "코멘트" }));
  sec.append(head);

  list.forEach((task) => {
    if (state.editingId === task.id) { sec.append(buildForm("recurring", task, cancelEdit)); return; }
    const e = getEntry(task.id) || {};
    const struck = isStruck(task, e);
    const row = dragTarget(el("div", { class: "rg rr", attrs: { "data-tid": task.id } }), task);
    row.append(el("span", { class: "rname" },
      el("div", { class: "rnline" },
        grip(task),
        el("span", { class: "rntext" }, struckText(task.title, task.id, struck)),
        rowActs(task)),
      el("span", { class: "cy" }, cycleLabel(task), missedBadge(task) ? " " : "", missedBadge(task))));
    dates.forEach((dt, i) => {
      const dk = DAYS[i];
      const cell = el("span", { class: "c" + (dt === state.today ? " tcol" : "") });
      cell.append(dayCheck(task, e, dk));
      row.append(cell);
    });
    row.append(el("span", { class: "endcell", text: e.endDate ? md(e.endDate) : "—" }));
    row.append(makeEditable({ ...entryField(task.id, "comment"), placeholder: "코멘트", label: task.title + " — 코멘트" }));
    sec.append(row);
  });
  return sec;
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
  const prior = latestPriorEntry(state.data.entries, state.data.weeks, task.id, state.weekId, () => true);
  // 직전 해당 주기 entry가 없거나 미수행
  const e = prior && prior.entry;
  const missed = !e || !isStruck(task, e);
  // 단, 직전 주차가 실제 해당 주기였는지는 Phase 3에서 정교화. 여기선 entry 유무로 근사.
  return missed && prior ? el("span", { class: "badge bs nb", text: "직전 미수행" }) : null;
}
function dayCheck(task, e, dk) {
  if (task.cycle === "daily") {
    const on = e.checks && e.checks[dk];
    return el("button", { class: "bx" + (on ? " on" : ""), attrs: { "aria-label": DAY_KO[dk] },
      on: { click: () => toggleDaily(task, dk) } });
  }
  const isDone = e.doneDay === dk;
  return el("button", { class: "bx " + (isDone ? "on" : "lt"), attrs: { "aria-label": DAY_KO[dk] },
    on: { click: () => toggleDoneDay(task, dk) } });
}

// ── 섹션: 주간 업무 ──
function renderAdhoc() {
  let list = visibleTasks("adhoc");
  // 마감 임박순(마감 미정 마지막). 완료해도 위치가 바뀌지 않도록 완료 여부는 정렬에 쓰지 않음.
  list = list.slice().sort((a, b) => {
    const av = a.dueDate || "9999-99-99", bv = b.dueDate || "9999-99-99";
    if (av !== bv) return av < bv ? -1 : 1;
    return (a.createdAt || "") < (b.createdAt || "") ? -1 : 1;
  });
  const undone = list.filter((t) => t.status !== "done").length;
  const waiting = list.filter((t) => t.status === "waiting").length;
  const overdue = list.filter((t) => t.status !== "done" && t.dueDate && t.dueDate < state.today).length;
  const summary = el("span", { class: "sm" },
    `미완료 ${undone}`, waiting ? ` · 회신 대기 ${waiting}` : "",
    overdue ? el("span", {}, " · ", el("span", { class: "over", text: `마감 초과 ${overdue}` })) : "");
  const sec = sectionShell("i-list", "주간 업무", summary, "+ 주간 업무 추가", "adhoc");
  sec.append(quickAddRow());
  if (list.length === 0) { sec.append(el("div", { class: "empty", text: "이번 주 주간 업무가 없습니다. 위 칸에 한 줄로 추가하거나 [+ 주간 업무 추가]를 누르세요." })); return sec; }

  const head = el("div", { class: "wl wh" },
    el("span", {}), el("span", { text: "요청부서" }), el("span", { text: "업무 내용" }),
    el("span", { text: "마감" }), el("span", { text: "상태" }), el("span", {}));
  sec.append(head);

  list.forEach((task) => {
    if (state.editingId === task.id) { sec.append(buildForm("adhoc", task, cancelEdit)); return; }
    const e = getEntry(task.id) || {};
    const done = task.status === "done";
    const open = state.expanded.has(task.id);
    const titleCell = el("div", { class: "ctcell" },
      el("div", { class: "ctline" },
        el("span", { class: "ct" }, struckText(task.title, task.id, done)),
        icon("i-down", "chev")),
      adhocSub(task, e));
    const row = el("div", { class: "wl wr" + (open ? " open" : ""), attrs: { "data-tid": task.id },
      on: { click: (ev) => { if (ev.target.closest("button,textarea,.editable,a")) return; state.focusId = task.id; toggleExpand(task.id); } } },
      toggle(task, done),
      el("span", { class: "dept", text: task.department || "" }),
      titleCell,
      el("span", { class: "duecell" }, ...dueEls(task.dueDate, done)),
      el("span", { class: "stwrap" }, statusBadge(task), ...adhocBadges(task)),
      rowActs(task));
    if (open) row.append(adhocExpand(task));
    sec.append(row);
  });
  return sec;
}
function toggleExpand(id) {
  if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
  render();
}
function priorComments(taskId, limit = 3) {
  return state.data.weeks.filter((w) => w < state.weekId)
    .map((w) => ({ w, e: state.data.entries[entryKey(taskId, w)] }))
    .filter((x) => x.e && !x.e.deleted && (x.e.comment || "").trim())
    .sort((a, b) => (a.w < b.w ? 1 : -1)).slice(0, limit);
}
function adhocExpand(task) {
  // 왼쪽: 단일 메모(업무가 끝날 때까지 유지) / 오른쪽: 마감 변경 + 관련 메모
  const left = el("div", { class: "expcol" },
    el("span", { class: "lab", text: "메모" }),
    memoField(task, "클릭해서 메모를 입력하세요 (이 업무가 끝날 때까지 유지됩니다)"));

  const right = el("div", { class: "expcol ref" });
  // 마감 변경 이력
  const hist = (task.dueHistory || []).filter((h) => h.to);
  if (hist.length) {
    const block = el("div", { class: "fieldblock" }, el("span", { class: "lab", text: "마감 변경" }));
    block.append(el("div", { text: "최초 " + (originalDue(task.dueHistory) ? md(originalDue(task.dueHistory)) : "미정") + ` · 연기 ${deferralCount(task.dueHistory)}회` }));
    hist.forEach((h) => block.append(el("div", { class: "prevc", text: (h.from ? md(h.from) : "미정") + " → " + md(h.to) })));
    right.append(block);
  }
  right.append(relatedMemoBlock(task));

  return el("div", { class: "exp" }, left, right);
}
// 관련 메모 목록 + 출처 + [+ 메모 연결]. 주간·프로젝트 펼침 공용.
function relatedMemoBlock(task) {
  const block = el("div", { class: "fieldblock" }, el("span", { class: "lab", text: "관련 메모" }));
  const src = task.sourceNoteId && state.data.notes[task.sourceNoteId];
  if (src && !src.deleted) {
    block.append(el("div", { class: "memoitem" }, el("span", { class: "src", text: "출처 " }),
      el("button", { class: "link", text: noteLabel(src), on: { click: () => openEdit(src) } })));
  }
  const linked = linkedNotes(task.id);
  linked.forEach((n) => block.append(el("div", { class: "memoitem" },
    el("button", { class: "link", text: noteLabel(n), on: { click: () => openEdit(n) } }))));
  if (!src && linked.length === 0) block.append(el("div", { class: "ref", text: "연결된 메모 없음" }));
  block.append(el("button", { class: "link addlink", text: "+ 메모 연결", on: { click: (e) => openMemoPicker(task, e.currentTarget) } }));
  return block;
}
const ST = { todo: ["미착수", "bn"], doing: ["진행중", "bb"], waiting: ["회신 대기", "bc"], done: ["완료", "bo"] };
function statusBadge(task) { const [l, c] = ST[task.status] || ["", "bn"]; return el("span", { class: "badge " + c, text: l }); }
function adhocBadges(task) {
  const out = [];
  const n = weekOrdinal(task, state.weekId);
  if (n > 1 && task.status !== "done") out.push(el("span", { class: "badge bn nb", text: `${n}주째` }));
  // '연기 N회' 배지는 행에서 숨김(사용자 요청). 연기 이력(dueHistory)은 계속 기록되어
  // 검색 필터·상세에서 활용한다. deferralCount 는 그 용도로 유지.
  return out;
}
function adhocSub(task, e) {
  const bits = [];
  if (task.status === "waiting" && task.waitingSince) {
    const days = Math.max(0, Math.round((new Date(state.today) - new Date(task.waitingSince)) / 86400000));
    bits.push(`대기 ${days}일` + (task.waitingFor ? `: ${task.waitingFor}` : ""));
  }
  if (task.sourceNoteId && state.data.notes[task.sourceNoteId]) {
    const src = state.data.notes[task.sourceNoteId];
    bits.push(`출처: ${md(src.date)} ${src.title}`);
  }
  if (task.memo) bits.push(task.memo.split("\n")[0]);
  if (bits.length === 0) return null;
  return el("span", { class: "sub", text: bits.join(" · ") });
}

// ── 섹션: 회의·연수 메모 ──
const KIND = { meeting: "회의", training: "연수", etc: "기타" };
function renderNotes() {
  const list = Object.values(state.data.notes).filter((n) => !n.deleted && n.weekId === state.weekId)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const sec = sectionShell("i-doc", "회의·연수 메모", "", "+ 메모 추가", "note");
  if (list.length === 0) { sec.append(el("div", { class: "empty", text: "이번 주 메모가 없습니다." })); return sec; }
  list.forEach((note) => {
    if (state.editingId === note.id) { sec.append(buildForm("note", note, cancelEdit)); return; }
    const wd = ["일", "월", "화", "수", "목", "금", "토"][new Date(note.date).getDay()];
    sec.append(el("div", { class: "note",
      on: { click: (ev) => { if (ev.target.closest("button,a,.editable,textarea")) return; openEdit(note); } } },
      el("span", { class: "nd", text: `${md(note.date)} ${wd} · ${KIND[note.kind] || ""}` }),
      el("div", {},
        el("div", { class: "nt", text: note.title || `${md(note.date)}(${wd}) ${KIND[note.kind] || ""}` }),
        el("p", { text: (note.body || "").split("\n")[0].replace(/^-\s+/, "") })),
      el("span", { class: "nd noteright" }, relatedNoteMeta(note), rowActs(note))));
  });
  return sec;
}
function relatedNoteMeta(note) {
  const rel = (note.relatedTaskIds || []).length;
  const follow = state.data.tasks.filter((t) => t.sourceNoteId === note.id && !t.deleted).length;
  const p = [];
  if (rel) p.push(`관련 업무 ${rel}`);
  if (follow) p.push(`후속 업무 ${follow}`);
  return p.join(" · ");
}

// ── 공통 조각 ──
function sectionShell(iconId, title, summary, addLabel, addType) {
  const st = el("div", { class: "st" }, icon(iconId), el("h2", { text: title }));
  if (summary) st.append(summary.nodeType ? summary : el("span", { class: "sm", text: summary }));
  st.append(el("button", { class: "add", text: addLabel,
    on: { click: (e) => openAdd(addType, e.target.closest("section")) } }));
  return el("section", { class: "card", attrs: { "data-kind": addType } }, st);
}
function toggle(task, done) {
  return el("button", { class: "tog" + (done ? " done" : ""), attrs: { "aria-label": "완료 토글", "aria-pressed": String(done) },
    on: { click: () => toggleDone(task) } });
}
function rowActs(task) {
  return el("span", { class: "rowacts" },
    el("button", { class: "b", attrs: { "aria-label": "더보기" },
      on: { click: (e) => { e.stopPropagation(); openRowMenu(e.currentTarget, task); } } }, icon("i-dots")));
}

// ── 조작(메모리 내 변경 → 재렌더). 저장은 Phase 4. ──
function toggleDone(task) {
  if (task.type === "project") task.status = task.status === "done" ? "active" : "done";
  else if (task.type === "adhoc") task.status = task.status === "done" ? "todo" : "done";
  task.doneWeek = task.status === "done" ? state.weekId : null;
  task.doneDate = task.status === "done" ? state.today : null;
  task.updatedAt = new Date().toISOString();
  state.animateTaskId = task.status === "done" ? task.id : null;
  render();
}
function ensureEntry(taskId) {
  const key = entryKey(taskId, state.weekId);
  if (!state.data.entries[key]) state.data.entries[key] = { taskId, weekId: state.weekId };
  return state.data.entries[key];
}
function toggleDaily(task, dk) {
  const e = ensureEntry(task.id);
  e.checks = e.checks || { mon: false, tue: false, wed: false, thu: false, fri: false };
  e.checks[dk] = !e.checks[dk];
  e.updatedAt = new Date().toISOString();
  state.animateTaskId = isStruck(task, e) ? task.id : null;
  render();
}
function toggleDoneDay(task, dk) {
  const e = ensureEntry(task.id);
  e.doneDay = e.doneDay === dk ? null : dk;
  e.updatedAt = new Date().toISOString();
  state.animateTaskId = isStruck(task, e) ? task.id : null;
  render();
}

// ── 추가/편집 폼 ──
function taskKind(t) { return t.type || "note"; }
function defaultNoteDate() {
  const mon = state.weekId, sun = addDays(state.weekId, 6);
  return (state.today >= mon && state.today <= sun) ? state.today : mon;
}
function rememberDept(d) {
  if (d && !state.data.settings.departments.includes(d)) {
    state.data.settings.departments.push(d);
    state.data.settings.updatedAt = new Date().toISOString();
  }
}
// 날짜 검증: "YYYY-MM-DD" 실제 날짜면 그대로, 아니면 null
function normDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v || "").trim());
  if (!m) return null;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  return (dt.getMonth() + 1 === +m[2] && dt.getDate() === +m[3]) ? m[0] : null;
}
// 한 줄 빠른 추가: "[부서] 업무 내용 ~9/25" (16장 → 데스크톱에 먼저)
function parseLooseDate(x) {
  const d = (x || "").replace(/\D/g, "");
  const y = new Date().getFullYear();
  if (d.length === 8) return normDate(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`);
  if (d.length === 4) return normDate(`${y}-${d.slice(0, 2)}-${d.slice(2)}`);
  const m = (x || "").match(/^(\d{1,2})[./-](\d{1,2})$/);
  if (m) return normDate(`${y}-${String(m[1]).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`);
  return null;
}
function parseQuickAdd(str) {
  let s = (str || "").trim();
  if (!s) return null;
  let dept = "", due = null;
  const dm = s.match(/\[([^\]]+)\]/);
  if (dm) { dept = dm[1].trim(); s = s.replace(dm[0], " "); }
  const tm = s.match(/~(\S+)/);
  if (tm) { due = parseLooseDate(tm[1]); s = s.replace(tm[0], " "); }
  const title = s.replace(/\s+/g, " ").trim();
  return title ? { dept, due, title } : null;
}
function quickAdd(str) {
  const p = parseQuickAdd(str);
  if (!p) return;
  const now = new Date().toISOString();
  rememberDept(p.dept);
  state.data.tasks.push({
    id: crypto.randomUUID(), type: "adhoc", title: p.title, memo: "", status: "todo",
    department: p.dept, dueDate: p.due, dueHistory: p.due ? recordDueChange([], null, p.due, now) : [],
    waitingFor: "", waitingSince: null, sourceNoteId: null, doneWeek: null, doneDate: null,
    createdWeek: state.weekId, createdAt: now, updatedAt: now, deleted: false,
  });
  state.focusQuick = true;
  render();
}
function quickAddRow() {
  const input = el("input", { class: "qinput", attrs: { type: "text", placeholder: "빠른 추가:  [부서] 업무 내용 ~9/25", autocomplete: "off", "aria-label": "한 줄 빠른 추가" } });
  return el("form", { class: "qadd", on: { submit: (e) => { e.preventDefault(); quickAdd(input.value); } } },
    el("span", { class: "qplus" }), input, el("span", { class: "qhint" }, el("kbd", { text: "Enter" })));
}
// 드래그 순서 변경 (같은 구분 안에서). tasks 배열 순서 = 표시 순서.
function reorderTask(dragId, targetId) {
  if (!dragId || dragId === targetId) return;
  const tasks = state.data.tasks;
  const di = tasks.findIndex((t) => t.id === dragId);
  const target = tasks.find((t) => t.id === targetId);
  if (di < 0 || !target || tasks[di].type !== target.type) return;
  const [moved] = tasks.splice(di, 1);
  const ti = tasks.findIndex((t) => t.id === targetId);
  tasks.splice(ti, 0, moved);
  moved.updatedAt = new Date().toISOString();
  render();
}
function grip(task) {
  return el("span", { class: "grip", attrs: { draggable: "true", title: "드래그로 순서 변경", "aria-label": "순서 변경 핸들" },
    on: { dragstart: (e) => { state.dragId = task.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", task.id); },
          dragend: () => { state.dragId = null; document.querySelectorAll(".dragover").forEach((x) => x.classList.remove("dragover")); } } }, "⠿");
}
function dragTarget(rowEl, task) {
  rowEl.addEventListener("dragover", (e) => { if (state.dragId && taskById(state.dragId)?.type === task.type) { e.preventDefault(); rowEl.classList.add("dragover"); } });
  rowEl.addEventListener("dragleave", () => rowEl.classList.remove("dragover"));
  rowEl.addEventListener("drop", (e) => { e.preventDefault(); rowEl.classList.remove("dragover"); reorderTask(state.dragId || e.dataTransfer.getData("text/plain"), task.id); });
  return rowEl;
}
// 텍스트 날짜칸: "20260930" 연속 입력 시 자동으로 2026-09-30 형식으로 변환
function dateInput(name, value) {
  const i = el("input", { attrs: { name, type: "text", inputmode: "numeric", placeholder: "YYYY-MM-DD", autocomplete: "off", value: value || "" } });
  i.addEventListener("input", () => {
    const d = i.value.replace(/\D/g, "").slice(0, 8);
    i.value = d.length > 6 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`
      : d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
  });
  return i;
}
function openAdd(type, sectionEl) {
  if (!sectionEl || sectionEl.querySelector(".addform")) return;
  const form = buildForm(type, null, () => form.remove());
  sectionEl.querySelector(".st").after(form);
  form.querySelector("input,select,textarea")?.focus();
}
function openEdit(task) {
  // 그 자리에서 편집: 해당 행이 편집 폼으로 바뀐다.
  state.editingId = task.id;
  render();
  document.querySelector(".addform input,.addform select,.addform textarea")?.focus();
}
function buildForm(type, task, onCancel) {
  const isEdit = !!task;
  const form = el("form", { class: "addform" });
  const row = (label, node) => el("label", { class: "ff" }, el("span", { class: "ffl", text: label }), node);
  const inp = (name, attrs) => el("input", { attrs: { name, ...attrs } });
  const sel = (name, opts, val) => {
    const s = el("select", { attrs: { name } });
    opts.forEach(([v, l]) => { const o = el("option", { attrs: { value: v }, text: l }); if (v === val) o.selected = true; s.append(o); });
    return s;
  };
  const rows = [];
  if (type === "project") {
    rows.push(row("프로젝트명", inp("title", { type: "text", required: "", value: task ? task.title : "" })));
    rows.push(row("타겟일", dateInput("targetDate", task && task.targetDate)));
    // 상태는 신규 등록 시 항상 '진행중' — 편집할 때만 바꿀 수 있게 한다.
    if (isEdit) rows.push(row("상태", sel("status", [["active", "진행중"], ["hold", "보류"], ["done", "완료"]], task.status)));
  } else if (type === "recurring") {
    rows.push(row("업무명", inp("title", { type: "text", required: "", value: task ? task.title : "" })));
    const cyc = sel("cycle", [["daily", "매일"], ["weekly", "매주"], ["biweekly", "격주"], ["monthly", "매월"]], task ? task.cycle : "weekly");
    rows.push(row("주기", cyc));
    const mwRow = row("매월 세부", sel("monthlyWeek", [["1", "첫째 주"], ["2", "둘째 주"], ["3", "셋째 주"], ["4", "넷째 주"], ["last", "마지막 주"]], (task && task.monthlyWeek) || "1"));
    mwRow.hidden = (task ? task.cycle : "weekly") !== "monthly";
    rows.push(mwRow);
    // 수행 요일(매일 외 주기): 보통 무슨 요일에 하는지
    const wdRow = row("수행 요일", sel("weekday", [["", "미정"], ["mon", "월"], ["tue", "화"], ["wed", "수"], ["thu", "목"], ["fri", "금"]], (task && task.weekday) || ""));
    wdRow.hidden = (task ? task.cycle : "weekly") === "daily";
    rows.push(wdRow);
    cyc.addEventListener("change", () => { mwRow.hidden = cyc.value !== "monthly"; wdRow.hidden = cyc.value === "daily"; });
    rows.push(row("시작일", dateInput("startDate", (task && task.startDate) || state.today)));
    if (isEdit) rows.push(row("상태", sel("status", [["active", "활성"], ["stopped", "중단"]], task.status)));
  } else if (type === "adhoc") {
    rows.push(row("요청부서", inp("department", { type: "text", required: "", list: "deptlist", value: (task && task.department) || "" })));
    rows.push(row("업무 내용", inp("title", { type: "text", required: "", value: task ? task.title : "" })));
    rows.push(row("마감 예정일", dateInput("dueDate", task && task.dueDate)));
    // 신규 등록 시 상태는 '미착수' 고정, 편집할 때만 상태 변경
    if (isEdit) rows.push(row("상태", sel("status", [["todo", "미착수"], ["doing", "진행중"], ["waiting", "회신 대기"], ["done", "완료"]], task.status)));
    const dl = el("datalist", { attrs: { id: "deptlist" } });
    (state.data.settings.departments || []).forEach((d) => dl.append(el("option", { attrs: { value: d } })));
    form.append(dl);
  } else if (type === "note") {
    form.classList.add("note-form");
    rows.push(row("종류", sel("kind", [["meeting", "회의"], ["training", "연수"], ["etc", "기타"]], (task && task.kind) || "meeting")));
    rows.push(row("날짜", dateInput("date", (task && task.date) || defaultNoteDate())));
    const titleRow = row("제목", inp("title", { type: "text", value: (task && task.title) || "" }));
    titleRow.classList.add("ff-grow");
    rows.push(titleRow);
    const bodyRow = row("본문", el("textarea", { class: "edit-ta", attrs: { name: "body", rows: "6" } }, (task && task.body) || ""));
    bodyRow.classList.add("ff-wide");
    rows.push(bodyRow);
  }
  const actions = el("div", { class: "ffact" },
    el("button", { class: "tb pri", attrs: { type: "submit" }, text: isEdit ? "저장" : "추가" }),
    el("button", { class: "tb", attrs: { type: "button" }, text: "취소",
      on: { click: () => (onCancel ? onCancel() : form.remove()) } }));
  form.append(...rows, actions);
  form.addEventListener("submit", (e) => { e.preventDefault(); submitForm(type, task, form); });
  return form;
}
function submitForm(type, task, form) {
  const f = form.elements, now = new Date().toISOString();
  if (task) {
    if (f.title) task.title = f.title.value.trim();
    if (type === "project") { task.targetDate = normDate(f.targetDate.value); if (f.status) task.status = f.status.value; }
    if (type === "recurring") { task.cycle = f.cycle.value; task.monthlyWeek = f.cycle.value === "monthly" ? f.monthlyWeek.value : null; task.weekday = f.cycle.value === "daily" ? null : (f.weekday.value || null); task.startDate = normDate(f.startDate.value) || task.startDate; if (f.status) task.status = f.status.value; }
    if (type === "adhoc") {
      task.department = f.department.value.trim(); rememberDept(task.department);
      const nd = normDate(f.dueDate.value);
      if (nd !== task.dueDate) { task.dueHistory = recordDueChange(task.dueHistory, task.dueDate, nd, now); task.dueDate = nd; }
      if (f.status) task.status = f.status.value;
    }
    if (type === "note") { task.kind = f.kind.value; task.date = normDate(f.date.value) || task.date; task.title = f.title.value.trim(); task.body = f.body.value; }
    task.updatedAt = now;
  } else if (type === "note") {
    const id = crypto.randomUUID();
    state.data.notes[id] = { id, weekId: state.weekId, date: normDate(f.date.value) || defaultNoteDate(), kind: f.kind.value, title: f.title.value.trim(), body: f.body.value, relatedTaskIds: [], createdAt: now, updatedAt: now, deleted: false };
  } else {
    const base = { id: crypto.randomUUID(), type, title: f.title.value.trim(), memo: "", createdWeek: state.weekId, createdAt: now, updatedAt: now, deleted: false };
    if (type === "project") Object.assign(base, { status: "active", targetDate: normDate(f.targetDate.value), doneWeek: null, doneDate: null });
    if (type === "recurring") Object.assign(base, { status: "active", cycle: f.cycle.value, monthlyWeek: f.cycle.value === "monthly" ? f.monthlyWeek.value : null, weekday: f.cycle.value === "daily" ? null : (f.weekday.value || null), startDate: normDate(f.startDate.value) || state.today, stoppedWeek: null, stoppedDate: null });
    if (type === "adhoc") {
      const due = normDate(f.dueDate.value); rememberDept(f.department.value.trim());
      Object.assign(base, { status: "todo", department: f.department.value.trim(), dueDate: due, dueHistory: due ? recordDueChange([], null, due, now) : [], waitingFor: "", waitingSince: null, sourceNoteId: null, doneWeek: null, doneDate: null });
    }
    state.data.tasks.push(base);
  }
  state.editingId = null;
  form.remove();
  render();
}

// ── 메모 연결 (업무↔메모, note.relatedTaskIds 한 곳에 저장. 4.5) ──
function linkedNotes(taskId) {
  return Object.values(state.data.notes)
    .filter((n) => !n.deleted && (n.relatedTaskIds || []).includes(taskId))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}
function noteLabel(n) { return `${md(n.date)} ${n.title || KIND[n.kind] || "메모"}`; }
const TYPE_KO = { project: "프로젝트", recurring: "반복", adhoc: "주간" };
function toggleLinkData(note, taskId) {
  note.relatedTaskIds = note.relatedTaskIds || [];
  const i = note.relatedTaskIds.indexOf(taskId);
  if (i >= 0) note.relatedTaskIds.splice(i, 1); else note.relatedTaskIds.push(taskId);
  note.updatedAt = new Date().toISOString();
}
// 체크 목록 팝업. getItems: () => [{label, checked, onToggle}]. 닫을 때 전체 렌더.
function openPicker(anchorBtn, title, getItems) {
  closeMenu();
  const menu = el("div", { class: "rowmenu pickmenu" }, el("div", { class: "pickhd", text: title }));
  const listWrap = el("div", { class: "picklist" });
  menu.append(listWrap);
  function rebuild() {
    listWrap.textContent = "";
    const items = getItems();
    if (items.length === 0) { listWrap.append(el("div", { class: "pickempty", text: "연결할 항목이 없습니다" })); return; }
    items.forEach((it) => listWrap.append(el("button", {
      class: "mi2 pickrow" + (it.checked ? " on" : ""),
      on: { click: (e) => { e.stopPropagation(); it.onToggle(); rebuild(); } },
    }, el("span", { class: "pchk" }, it.checked ? "✓" : ""), el("span", { class: "plbl", text: it.label }))));
  }
  rebuild();
  const r = anchorBtn.getBoundingClientRect();
  menu.style.position = "fixed";
  menu.style.top = Math.min(r.bottom + 4, window.innerHeight - 320) + "px";
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 280)) + "px";
  document.body.append(menu);
  state._menu = menu;
  const onDoc = (e) => { if (!menu.contains(e.target)) { closeMenu(); render(); } };
  menu._onDoc = onDoc;
  setTimeout(() => document.addEventListener("mousedown", onDoc, true), 0);
}
function openMemoPicker(task, btn) {
  openPicker(btn, `'${task.title}'에 연결할 메모`, () =>
    Object.values(state.data.notes).filter((n) => !n.deleted).sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((n) => ({ label: noteLabel(n), checked: (n.relatedTaskIds || []).includes(task.id), onToggle: () => toggleLinkData(n, task.id) })));
}
function openTaskPicker(note, btn) {
  openPicker(btn, `'${note.title || "메모"}'에 연결할 업무`, () =>
    (state.data.tasks || []).filter((t) => !t.deleted)
      .map((t) => ({ label: `[${TYPE_KO[t.type]}] ${t.title}`, checked: (note.relatedTaskIds || []).includes(t.id), onToggle: () => toggleLinkData(note, t.id) })));
}

// ── ⋯ 행 메뉴 ──
function closeMenu() {
  if (state._menu) { document.removeEventListener("mousedown", state._menu._onDoc, true); state._menu.remove(); state._menu = null; }
}
function openRowMenu(btn, task) {
  closeMenu();
  const r = btn.getBoundingClientRect();
  const isNote = taskKind(task) === "note";
  const linkItem = isNote
    ? el("button", { class: "mi2", text: "업무 연결", on: { click: () => { closeMenu(); openTaskPicker(task, btn); } } })
    : el("button", { class: "mi2", text: "메모 연결", on: { click: () => { closeMenu(); openMemoPicker(task, btn); } } });
  const menu = el("div", { class: "rowmenu" },
    el("button", { class: "mi2", text: "편집", on: { click: () => { closeMenu(); openEdit(task); } } }),
    linkItem,
    el("button", { class: "mi2 danger", text: "삭제", on: { click: () => { closeMenu(); deleteTask(task); } } }));
  menu.style.position = "fixed";
  menu.style.top = (r.bottom + 4) + "px";
  menu.style.left = Math.max(8, Math.min(r.right - 150, window.innerWidth - 158)) + "px";
  document.body.append(menu);
  state._menu = menu;
  const onDoc = (e) => { if (!menu.contains(e.target)) closeMenu(); };
  menu._onDoc = onDoc;
  setTimeout(() => document.addEventListener("mousedown", onDoc, true), 0);
}
function deleteTask(task) {
  const name = task.title || "이 항목";
  const warn = taskKind(task) === "note"
    ? `'${name}' 메모를 삭제할까요?`
    : `'${name}'을(를) 삭제할까요?\n모든 주차 기록이 함께 삭제됩니다. (완료·중단 처리를 권장합니다)`;
  if (!confirm(warn)) return;
  task.deleted = true; task.updatedAt = new Date().toISOString();
  state.expanded.delete(task.id);
  render();
}

// ── 전체 렌더 ──
function render() {
  closeMenu();
  const main = document.getElementById("main");
  main.textContent = "";
  main.append(renderHeader(), renderProjects(), renderRecurring(), renderAdhoc(), renderNotes());
  state.animateTaskId = null; // 애니메이션은 이번 렌더 1회만
  if (state.focusId) {
    const fe = main.querySelector(`[data-tid="${CSS.escape(state.focusId)}"]`);
    if (fe) { fe.classList.add("focused"); fe.scrollIntoView({ block: "nearest" }); }
    else state.focusId = null;
  }
  if (state.focusQuick) { state.focusQuick = false; main.querySelector(".qinput")?.focus(); }
}

// ── 키보드 단축키 (11장 / pc-benchmark) ──
function taskById(id) { return state.data.tasks.find((t) => t.id === id); }
function focusableTids() { return [...document.querySelectorAll("#main [data-tid]")].map((e) => e.getAttribute("data-tid")); }
function moveFocus(delta) {
  const ids = focusableTids(); if (!ids.length) return;
  let i = ids.indexOf(state.focusId);
  i = i < 0 ? (delta > 0 ? 0 : ids.length - 1) : Math.max(0, Math.min(ids.length - 1, i + delta));
  state.focusId = ids[i]; render();
}
function weekNav(delta) {
  const idx = state.data.weeks.indexOf(state.weekId), ni = idx + delta;
  if (ni >= 0 && ni < state.data.weeks.length) { state.weekId = state.data.weeks[ni]; render(); }
}
function gotoThisWeek() {
  const wk = weekIdOf(state.today);
  state.weekId = state.data.weeks.includes(wk) ? wk : state.data.weeks[state.data.weeks.length - 1];
  render();
}
const SECTION_TITLE = { project: "프로젝트", recurring: "반복 업무", adhoc: "주간 업무", note: "회의·연수 메모" };
function openAddInSection(type) {
  const sec = [...document.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === SECTION_TITLE[type]);
  if (sec) { sec.scrollIntoView({ block: "nearest" }); openAdd(type, sec); }
}
function onKey(e) {
  const t = e.target;
  const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
    e.preventDefault(); document.querySelector(".palette-back") ? closePalette() : openPalette(); return;
  }
  if (typing || document.querySelector(".palette-back") || document.querySelector(".addform")) return;
  switch (e.key) {
    case "/": e.preventDefault(); openPalette(); break;
    case "n": e.preventDefault(); openAddInSection("adhoc"); break;
    case "N": e.preventDefault(); openAddInSection("project"); break;
    case "r": case "R": e.preventDefault(); openAddInSection("recurring"); break;
    case "m": case "M": e.preventDefault(); openAddInSection("note"); break;
    case "[": e.preventDefault(); weekNav(-1); break;
    case "]": e.preventDefault(); weekNav(1); break;
    case "t": case "T": e.preventDefault(); gotoThisWeek(); break;
    case "j": e.preventDefault(); moveFocus(1); break;
    case "k": e.preventDefault(); moveFocus(-1); break;
    case "e": case "E": if (state.focusId) { e.preventDefault(); openEdit(taskById(state.focusId)); } break;
    case " ": { const tk = state.focusId && taskById(state.focusId); if (tk && (tk.type === "project" || tk.type === "adhoc")) { e.preventDefault(); toggleDone(tk); } break; }
    case "Enter": { const tk = state.focusId && taskById(state.focusId); if (tk && tk.type === "adhoc") { e.preventDefault(); toggleExpand(tk.id); } break; }
    case "?": e.preventDefault(); openShortcutHelp(); break;
    case "Escape": if (state.focusId) { state.focusId = null; render(); } break;
  }
}
document.addEventListener("keydown", onKey);

// ── 명령 팔레트 (⌘K / /) ──
function focusTask(t) {
  if (!isVisible(t, state.weekId) && t.createdWeek && state.data.weeks.includes(t.createdWeek)) state.weekId = t.createdWeek;
  state.focusId = t.id;
  if (t.type === "adhoc") state.expanded.add(t.id);
  render();
}
function paletteItems(q) {
  const cmds = [
    { label: "새 주간 업무", icon: "i-list", run: () => openAddInSection("adhoc") },
    { label: "새 프로젝트", icon: "i-fold", run: () => openAddInSection("project") },
    { label: "새 반복 업무", icon: "i-rep", run: () => openAddInSection("recurring") },
    { label: "메모 쓰기", icon: "i-pen", run: () => openAddInSection("note") },
    { label: "이번 주로 이동", icon: "i-cal", run: () => gotoThisWeek() },
  ];
  if (!q) {
    const weeks = state.data.weeks.slice().reverse().map((w) => ({ label: weekLabel(w), hint: w === state.weekId ? "현재" : "주차 이동", icon: "i-cal", run: () => { state.weekId = w; render(); } }));
    return [{ title: "명령", items: cmds }, { title: "주차", items: weeks }];
  }
  const lq = q.toLowerCase();
  const cmdMatch = cmds.filter((c) => c.label.toLowerCase().includes(lq));
  const res = search(state.data, { keyword: q }).slice(0, 8).map((r) => {
    if (r.kind === "note") { const n = r.item; return { label: noteLabel(n), hint: "메모", icon: "i-doc", run: () => openEdit(n) }; }
    const tk = r.item; return { label: `[${TYPE_KO[tk.type]}] ${tk.title}`, hint: "업무로 이동", icon: "i-cbx", run: () => focusTask(tk) };
  });
  return [{ title: "명령", items: cmdMatch }, { title: "검색 결과", items: res }];
}
function openPalette() {
  closeMenu();
  if (document.querySelector(".palette-back")) return;
  const input = el("input", { class: "pq", attrs: { type: "text", placeholder: "명령 실행 또는 검색…", autocomplete: "off", "aria-label": "명령 팔레트" } });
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
  const rows = [
    ["⌘K / /", "명령 팔레트"], ["N", "새 주간 업무"], ["Shift+N", "새 프로젝트"], ["R", "새 반복 업무"],
    ["M", "메모 쓰기"], ["[ ]", "이전/다음 주차"], ["T", "이번 주"], ["J / K", "업무 이동"],
    ["E", "편집"], ["Space", "완료 토글"], ["Enter", "펼치기"], ["Esc", "닫기/해제"],
  ];
  const list = el("div", { class: "plist" });
  rows.forEach(([k, d]) => list.append(el("div", { class: "pitem help" }, el("kbd", { text: k }), el("span", { class: "pil", text: d }))));
  const box = el("div", { class: "palette" }, el("div", { class: "pqwrap phelphd" }, el("b", { text: "키보드 단축키" })), list);
  const back = el("div", { class: "palette-back", on: { mousedown: (e) => { if (e.target === back) back.remove(); } } }, box);
  document.body.append(back);
  const onEsc = (e) => { if (e.key === "Escape") { back.remove(); document.removeEventListener("keydown", onEsc); } };
  document.addEventListener("keydown", onEsc);
}

render();

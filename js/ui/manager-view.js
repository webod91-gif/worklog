// 앱 안 업무 매니저 화면 (CLAUDE.md 18장).
//  · '오늘' 블록 제목 아래 한 줄: 시간대·상태에 맞는 말 + [정리하기]
//  · [정리하기]: 상세 보기와 같은 틀(PC 오른쪽 패널 / 아이폰 하단 시트)에서 정할 업무를 한 건씩
//  · 설정 > 업무 매니저: 말투, 근무 시간
// 업무 상태는 기존 함수(toggleDone·setDue·applyStatus)로만 바꾼다. 앱을 연 동안에만 말하고 알림은 보내지 않는다.
import { app } from "./app.js?v=68";
import { el, icon } from "./dom.js?v=68";
import { openPanel, closePanel, fillPanel, panelOpen, expandPanel } from "./panel.js?v=68";
import { todayAgenda } from "../core/today.js?v=68";
import { managerSays, managerPrefs, managerKey, moveChoices, hm, tidyLine, tidyEnd } from "../core/manager.js?v=68";
import { md, addDays, diffDays, weekIdOf } from "../core/dates.js?v=68";
import { applyStatus } from "../core/rules.js?v=68";
import { dueSortKey, dueText, timeMin } from "../core/due.js?v=68";
import { lsKey } from "../config.js?v=68";
import { readLeaves, leaveOn, mdw } from "../core/leave.js?v=68";

// ── 이 기기에만 두는 값: 이따 다시(업무 id → 분). 날짜가 바뀌면 비운다 ──
// (예전 '쉬는 날'(dayOff)은 v4.14부터 '오늘 휴가로' = settings.leaves로 바뀌어 읽지 않는다)
const LOCAL_KEY = lsKey("worklog.manager");
function readLocal(today) {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
    if (v && v.date === today) return { date: today, snooze: v.snooze || {}, dayOff: !!v.dayOff };
  } catch (_) { /* 저장소를 못 쓰면 비어 있는 것으로 */ }
  return { date: today, snooze: {}, dayOff: false };
}
function writeLocal(v) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)); } catch (_) {} }

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

/** 지금 매니저가 할 말. 이번 주를 보고 있지 않으면 null. */
function current() {
  const { state } = app;
  if (!state.data || state.weekId !== weekIdOf(state.today)) return null;
  const ag = todayAgenda(state.data, state.today);
  const l = readLocal(state.today);
  return { ag, say: managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), snooze: l.snooze }) };
}

/** 1분마다 비교할 열쇠: 바뀌면 화면을 다시 그린다(main.js checkToday). */
export function managerTick() {
  const c = current();
  return c ? managerKey(c.say) : "none";
}

function bubble() { return el("span", { class: "mav", attrs: { "aria-hidden": "true", title: "업무 매니저" } }, icon("i-chat")); }

/** '오늘' 블록 안 한 줄. 말투가 '끔'이면 null. */
export function managerLine(ag) {
  const { state } = app;
  const l = readLocal(state.today);
  const say = managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), snooze: l.snooze });
  if (!say) return null;
  // '오늘 휴가로'(18.12): 오늘 하루만 잡은 종일 휴가면 되돌리기, 여러 날 휴가 안이면 설정으로
  const lvToday = leaveOn(readLeaves(state.data.settings), state.today);
  const single = lvToday && lvToday.kind === "full" && lvToday.start === state.today && lvToday.end === state.today;
  const leaveItem = single ? { value: "unleave", label: "오늘 휴가 되돌리기" }
    : lvToday && lvToday.kind === "full" ? { value: "leaves", label: "휴가 일정 보기" }
      : { value: "leave", label: "오늘 휴가로" };
  const more = el("button", { class: "tb sq mgr-more", attrs: { type: "button", "aria-label": "업무 매니저 메뉴", "aria-haspopup": "menu" } }, icon("i-dots"));
  more.addEventListener("click", async (e) => {
    e.stopPropagation();
    const v = await app.pickMenu(more, [
      leaveItem,
      { value: "settings", label: "말투·근무 시간 설정" },
    ], null, { width: 200, label: "업무 매니저", plain: true });
    if (v === "leave") {
      saveLeaves([...rawLeaves(), { id: crypto.randomUUID(), start: state.today, end: state.today, kind: "full", memo: "" }]);
      app.toast("오늘을 휴가로 등록했습니다");
    } else if (v === "unleave") {
      saveLeaves(rawLeaves().filter((x) => !(x.kind === "full" && x.start === state.today && (x.end || x.start) === state.today)));
      app.toast("오늘 휴가를 되돌렸습니다");
    } else if (v === "settings" || v === "leaves") {
      app.setView("settings");
      const id = v === "leaves" ? "leave-set" : "mgr-set";
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    }
  });
  // 휴가 전에는 한 줄을 눈에 띄게(테마색 테두리) — 그냥 지나치지 않게
  return el("div", { class: "mgr" + (say.kind === "before" && say.action ? " lv" : ""), attrs: { role: "status", "aria-live": "polite" } },
    bubble(),
    el("div", { class: "mtx" }, el("p", { text: say.text }), say.extra ? el("p", { class: "mx", text: say.extra }) : null),
    el("div", { class: "macts" },
      say.action ? el("button", { class: "tb sm pri", text: "정리하기", attrs: { type: "button" }, on: { click: () => openTidy() } }) : null,
      more));
}

// ── 정리하기 ──
const isQuiet = () => managerPrefs(app.state.data.settings).tone === "quiet";

/** main.js 되돌리기: 정리하기에서 완료한 업무를 되돌리면 완료 반응을 지운다(18.5 오해 방지) */
export function tidyUndone() {
  const T = app.state.tidy;
  if (!T) return;
  T.said = tidyLine("undo", { quiet: isQuiet() }); T.lastKind = "undo";
  if (T.acted > 0) T.acted -= 1;
}

/** focusId: '오늘' 목록에서 누른 업무부터 보여 줄 때 */
export function openTidy(focusId = null) {
  const { state } = app;
  const c = current();
  if (!c || !c.say) return;
  state.detailId = null; state.detailEdit = false;
  state.tidy = { skipped: new Set(), handled: new Set(), focus: focusId, said: null, lastKind: null, open: null, total: c.say.decide.length, acted: 0, doneN: 0 };
  openPanel({ label: "정리하기", onClose: () => { state.tidy = null; app.render(); } });
  renderTidy();
}

/** main.js render()에서 매번 부른다. 정리하기가 열려 있으면 내용을 새로 채운다. */
export function renderTidy() {
  const { state } = app;
  const T = state.tidy;
  if (!T) return;
  const c = current();
  if (state.view !== "week" || !c || !c.say) { state.tidy = null; if (panelOpen()) closePanel(); return; }
  if (!panelOpen()) return;
  // 이번 정리에서 이미 정한 업무(오늘로 당김·회신 대기 등으로 아직 목록에 남은 것)는 다시 보이지 않는다
  const queue = c.say.decide.filter((t) => !T.skipped.has(t.id) && !T.handled.has(t.id));
  const cur = queue.find((t) => t.id === T.focus) || queue[0];
  const head = [el("div", { class: "dp-kind" }, el("span", { text: "업무 매니저" })), el("h2", { class: "dp-title", text: "정리하기" })];
  const quiet = isQuiet();
  const say = (text) => text ? el("div", { class: "tdy-say" }, bubble(), el("p", { text, attrs: { role: "status" } })) : null;

  if (!cur) {
    // 미룬 업무·건너뛴 업무가 남아 있으면 '모두 정리'라 하지 않는다(대사안 4.2)
    const snz = readLocal(state.today).snooze;
    const end = tidyEnd({
      snoozedAt: c.say.snoozed.map((t) => snz[t.id]),
      skipped: c.say.decide.filter((t) => T.skipped.has(t.id)).length,
      acted: T.acted, pending: c.say.decide.filter((t) => T.handled.has(t.id)).length, quiet,
    });
    // 마지막 동작 반응은 실제로 정리한 동작(완료·날짜·회신 대기)일 때만. 미룸·건너뜀은 끝 화면 문구와 겹친다
    const last = ["done", "move", "wait", "keep"].includes(T.lastKind) ? T.said : null;
    fillPanel(head, [say(last),
      el("div", { class: "tdy-fin" }, el("p", { text: end.title }), ...end.notes.map((n) => el("small", { text: n }))),
      el("div", { class: "tdy-acts" }, el("button", { class: "tb pri tdy-big", text: "닫기", attrs: { type: "button" }, on: { click: () => closePanel() } }))]);
    return;
  }
  T.focus = cur.id;
  const lv = c.ag.leave && c.ag.leave.phase === "before" ? c.ag.leave : null; // 휴가 전(18.12)
  const pre = lv && cur.dueDate > state.today;
  const over = cur.dueDate < state.today;
  const late = cur.dueDate === state.today && cur.dueTime && timeMin(cur.dueTime) <= nowMin(); // 오늘 마감 시간이 지남(v4.14). 내일 이후 마감엔 해당 없음
  const idx = Math.min(T.total, Math.max(1, T.total - queue.length + 1));
  const card = el("div", { class: "tdy-card" },
    el("div", { class: "tdy-top" },
      el("span", { class: "td-tag " + (over || late ? "seal" : "ct"), text: over ? `${diffDays(cur.dueDate, state.today)}일 초과` : late ? "시간 초과"
        : pre ? (cur.dueDate < lv.returnDay ? "휴가 중 마감" : "복귀 직후 마감") : "오늘 마감" }),
      el("span", { class: "tdy-n", text: `${idx} / ${Math.max(T.total, idx)}` })),
    el("button", { class: "tdy-ttl", text: cur.title, attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => app.openDetail(cur.id) } }),
    el("p", { class: "tdy-meta", text: `${cur.department || "부서 미정"} · 마감 ${dueText(cur.dueDate, cur.dueTime)}` }),
    cur.status === "waiting" ? el("p", { class: "tdy-meta", text: ["회신 대기", cur.waitingFor].filter(Boolean).join(" · ") }) : null);

  const toggleOpen = (k) => { T.open = T.open === k ? null : k; renderTidy(); if (T.open) expandPanel(); };
  // kind: done·move·wait는 정리(acted)로 센다. later는 미룸이라 세지 않는다
  const done = (kind, said, fn) => { T.said = said; T.lastKind = kind; if (kind !== "later") T.acted += 1; T.handled.add(cur.id); T.open = null; T.focus = null; fn(); };
  const acts = el("div", { class: "tdy-acts" });
  acts.append(el("button", { class: "tb pri tdy-big", text: "완료 처리", attrs: { type: "button" },
    on: { click: () => done("done", tidyLine("done", { quiet, arg: T.doneN++ }), () => app.toggleDone(cur)) } }));

  const move = (d) => {
    // 같은 날로는 옮긴 것이 아니므로 "옮겼다"고 하지 않는다(18.5 오해 방지)
    if (d === cur.dueDate) { T.said = tidyLine("same", { quiet, arg: md(d) }); T.lastKind = "same"; renderTidy(); return; }
    done("move", tidyLine("move", { quiet, arg: md(d) }), () => { app.setDue(cur, d); app.render(); });
  };
  if (pre) {
    // 휴가 전: 마감일 그대로 두기(다른 사람이 처리하거나 날짜를 따로 정해 둔 경우) — 이 휴가 동안 다시 묻지 않는다
    acts.append(el("button", { class: "tb tdy-big", text: "그대로 두기", attrs: { type: "button" },
      on: { click: () => done("keep", tidyLine("keep", { quiet }), () => {
        saveLeaves(rawLeaves().map((x) => ((x.id || `${x.start}_${x.kind || "full"}`) === lv.id ? { ...x, keep: [...new Set([...(x.keep || []), cur.id])] } : x)));
      }) } }));
  }
  if (lv) {
    // 휴가 전: [날짜 옮기기] 대신 휴가 전 마지막 근무일 / 복귀일
    if (cur.dueDate !== lv.lastDay) acts.append(el("button", { class: "tb tdy-big", text: `휴가 전으로 당기기 · ${mdw(lv.lastDay)}`, attrs: { type: "button" }, on: { click: () => move(lv.lastDay) } }));
    if (cur.dueDate !== lv.returnDay) acts.append(el("button", { class: "tb tdy-big", text: `복귀 후로 옮기기 · ${mdw(lv.returnDay)}`, attrs: { type: "button" }, on: { click: () => move(lv.returnDay) } }));
  } else acts.append(el("button", { class: "tb tdy-big", text: "날짜 옮기기", attrs: { type: "button", "aria-expanded": String(T.open === "due") }, on: { click: () => toggleOpen("due") } }));
  if (!lv && T.open === "due") {
    const box = el("div", { class: "tdy-sub" });
    moveChoices(state.today, addDays).forEach(([label, d]) =>
      box.append(el("button", { class: "tb sm", text: `${label} ${md(d)}`, attrs: { type: "button" }, on: { click: () => move(d) } })));
    const other = el("button", { class: "tb sm", text: "날짜 고르기", attrs: { type: "button", "aria-haspopup": "dialog" } });
    other.addEventListener("click", (e) => { e.stopPropagation(); app.openDatePicker(other, cur.dueDate, (d) => { if (d) move(d); }); });
    box.append(other);
    acts.append(box);
  }

  // 이미 회신 대기인 업무는 [회신 대기로]를 보이지 않는다
  if (cur.status !== "waiting") acts.append(el("button", { class: "tb tdy-big", text: "회신 대기로", attrs: { type: "button", "aria-expanded": String(T.open === "wait") }, on: { click: () => toggleOpen("wait") } }));
  if (cur.status !== "waiting" && T.open === "wait") {
    const inp = el("input", { class: "tdy-in", attrs: { type: "text", maxlength: "100", placeholder: "기다리는 회신이나 자료(선택)", "aria-label": "대기 대상", value: cur.waitingFor || "" } });
    const go = () => done("wait", tidyLine("wait", { quiet }), () => {
      applyStatus(cur, "waiting", { weekId: state.weekId, today: state.today });
      const w = inp.value.trim();
      if (w) cur.waitingFor = w;
      cur.updatedAt = new Date().toISOString();
      app.render();
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); go(); } });
    acts.append(el("div", { class: "tdy-sub" }, inp, el("button", { class: "tb sm pri", text: "회신 대기로 두기", attrs: { type: "button" }, on: { click: go } })));
  }

  acts.append(el("button", { class: "tb tdy-big", text: "이따 다시", attrs: { type: "button", "aria-expanded": String(T.open === "later") }, on: { click: () => toggleOpen("later") } }));
  if (T.open === "later") {
    const prefs = managerPrefs(state.data.settings);
    const a = nowMin() + 60, b = prefs.end - 60;
    const snooze = (m) => done("later", tidyLine("later", { quiet, arg: hm(m) }), () => {
      const l = readLocal(state.today); l.snooze[cur.id] = m; writeLocal(l); app.render();
    });
    const box = el("div", { class: "tdy-sub" });
    if (a < 24 * 60) box.append(el("button", { class: "tb sm", text: `1시간 뒤 ${hm(a)}`, attrs: { type: "button" }, on: { click: () => snooze(a) } }));
    if (b > a) box.append(el("button", { class: "tb sm", text: `퇴근 1시간 전 ${hm(b)}`, attrs: { type: "button" }, on: { click: () => snooze(b) } }));
    if (!box.children.length) box.append(el("span", { class: "tdy-meta", text: tidyLine("noLater", { quiet }) }));
    acts.append(box);
  }
  acts.append(el("button", { class: "tdy-skip", text: "건너뛰기", attrs: { type: "button" },
    on: { click: () => { T.skipped.add(cur.id); T.open = null; T.focus = null; T.said = tidyLine("skip", { quiet }); T.lastKind = "skip"; renderTidy(); } } }));

  fillPanel(head, [say(T.said || (lv ? tidyLine("startLeave", { quiet, arg: T.total }) : tidyLine("start", { quiet }))), card, acts]);
  if (T.open) requestAnimationFrame(() => document.querySelector(".tdy-in")?.focus({ preventScroll: true }));
}

// ── 설정 > 업무 매니저 ──
export function managerSettingsCard({ setCard, setRow, desc }) {
  const { state } = app;
  const p = managerPrefs(state.data.settings);
  const save = (patch, msg) => {
    const s = state.data.settings;
    s.manager = { tone: p.tone, start: hm(p.start), end: hm(p.end), ...(s.manager || {}), ...patch };
    s.updatedAt = new Date().toISOString();
    app.changed(); app.render(); app.toast(msg);
  };
  const tones = [["off", "끔"], ["quiet", "조용히"], ["normal", "보통"], ["thorough", "꼼꼼히"]];
  const segs = el("div", { class: "segs fsegs", attrs: { role: "radiogroup", "aria-label": "말투" } },
    ...tones.map(([v, l]) => {
      const r = el("input", { attrs: { type: "radio", name: "mgr-tone", value: v } });
      r.checked = v === p.tone;
      r.addEventListener("change", () => save({ tone: v }, v === "off" ? "업무 매니저를 껐습니다" : `말투를 '${l}'${v === "normal" ? "으로" : "로"} 바꿨습니다`));
      return el("label", { class: "seg" + (v === p.tone ? " on" : "") }, r, el("span", { text: l }));
    }));
  const hours = (from, to) => Array.from({ length: (to - from) * 2 + 1 }, (_, i) => from * 60 + i * 30);
  const sel = (label, list, val, key) => {
    const s = el("select", { class: "setinput setsel", attrs: { "aria-label": label } });
    list.forEach((m) => { const o = el("option", { attrs: { value: hm(m) }, text: hm(m) }); if (m === val) o.selected = true; s.append(o); });
    s.addEventListener("change", () => save({ [key]: s.value }, "근무 시간을 바꿨습니다"));
    return s;
  };
  const card = setCard("업무 매니저",
    setRow("말투", segs),
    setRow("근무 시간", el("div", { class: "mgr-hours" }, sel("근무 시작", hours(6, 11), p.start, "start"), el("span", { class: "tilde", text: "~", attrs: { "aria-hidden": "true" } }), sel("근무 끝", hours(15, 22), p.end, "end"))),
    desc("'오늘' 블록에서 오늘 마감·마감 초과인 주간 업무를 챙기고, 완료 처리·날짜 옮기기·회신 대기 중에서 고르게 돕습니다. 앱을 연 동안에만 말하고 알림은 보내지 않습니다. 회신 대기와 마감 미정 업무는 재촉하지 않습니다."),
    desc("말투와 근무 시간은 연결된 다른 기기에도 같이 적용됩니다. '이따 다시'는 이 기기에만 기억합니다."));
  card.id = "mgr-set";
  return card;
}

// ── 휴가 일정 (18.12): settings.leaves, 모든 기기에 같이 적용 ──
const rawLeaves = () => (Array.isArray(app.state.data.settings.leaves) ? app.state.data.settings.leaves.slice() : []);
function saveLeaves(list) {
  const s = app.state.data.settings;
  s.leaves = readLeaves({ leaves: list }); // 바로잡고 시작일 순으로
  s.updatedAt = new Date().toISOString();
  app.changed(); app.render();
}
const LEAVE_KIND = { full: "종일", am: "오전 반차", pm: "오후 반차" };
let leaveEditId = null; // 수정 중인 휴가

export function leaveSettingsCard({ setCard, desc }) {
  const { state } = app;
  const list = readLeaves(state.data.settings);
  const editing = list.find((l) => l.id === leaveEditId) || null;
  if (!editing) leaveEditId = null;
  const span = (l) => (l.start === l.end ? mdw(l.start) : `${mdw(l.start)} ~ ${mdw(l.end)}`);

  // 입력: 시작일 · 끝일 · 종류 · 메모 · [추가]/[저장]
  const start = app.dateField("lv-start", editing ? editing.start : "", { label: "시작일 고르기" });
  const end = app.dateField("lv-end", editing ? editing.end : "", { label: "끝일 고르기" });
  start.input.placeholder = "시작일"; end.input.placeholder = "끝일(하루면 비움)";
  start.input.setAttribute("aria-label", "휴가 시작일"); end.input.setAttribute("aria-label", "휴가 끝일");
  let kind = editing ? editing.kind : "full";
  const kinds = el("div", { class: "segs fsegs", attrs: { role: "radiogroup", "aria-label": "휴가 종류" } },
    ...Object.entries(LEAVE_KIND).map(([v, l]) => {
      const r = el("input", { attrs: { type: "radio", name: "lv-kind", value: v } });
      r.checked = v === kind;
      r.addEventListener("change", () => {
        kind = v;
        kinds.querySelectorAll(".seg").forEach((x) => x.classList.toggle("on", x.querySelector("input").checked));
        end.hidden = v !== "full"; // 반차는 하루
      });
      return el("label", { class: "seg" + (v === kind ? " on" : "") }, r, el("span", { text: l }));
    }));
  end.hidden = kind !== "full";
  const memo = el("input", { class: "setinput lv-memo", attrs: { type: "text", maxlength: "60", placeholder: "메모(선택)", "aria-label": "휴가 메모", value: editing ? editing.memo : "" } });
  const submit = () => {
    const s = app.normDate(start.input.value);
    if (!s) { app.toast("시작일을 9.25 또는 2026-09-25처럼 입력하세요"); start.input.focus(); return; }
    let e = kind === "full" ? (end.input.value.trim() ? app.normDate(end.input.value) : s) : s;
    if (!e) { app.toast("끝일을 읽지 못했습니다. 9.25 또는 2026-09-25처럼 입력하세요"); end.input.focus(); return; }
    const item = { id: editing ? editing.id : crypto.randomUUID(), start: s, end: e, kind, memo: memo.value.trim(), ...(editing && editing.keep ? { keep: editing.keep } : {}) };
    leaveEditId = null;
    saveLeaves(editing ? rawLeaves().map((x) => (x.id === editing.id ? item : x)) : [...rawLeaves(), item]);
    app.toast(editing ? "휴가를 수정했습니다" : "휴가를 추가했습니다");
  };
  memo.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); submit(); } });
  const form = el("div", { class: "lv-form" },
    el("div", { class: "lv-dates" }, start, end), kinds, memo,
    el("div", { class: "lv-acts" },
      editing ? el("button", { class: "tb", text: "취소", attrs: { type: "button" }, on: { click: () => { leaveEditId = null; app.render(); } } }) : null,
      el("button", { class: "tb pri", text: editing ? "저장" : "휴가 추가", attrs: { type: "button" }, on: { click: submit } })));

  const row = (l) => el("li", { class: "lv-row" + (l.id === leaveEditId ? " on" : "") },
    el("div", { class: "lv-txt" }, el("b", { text: span(l) }), el("span", { text: [LEAVE_KIND[l.kind], l.memo].filter(Boolean).join(" · ") })),
    el("button", { class: "tb sm ghost", text: "수정", attrs: { type: "button", "aria-label": `${span(l)} 휴가 수정` }, on: { click: () => { leaveEditId = l.id; app.render(); requestAnimationFrame(() => document.getElementById("leave-set")?.scrollIntoView({ block: "start" })); } } }),
    el("button", { class: "tb sm ghost danger", text: "삭제", attrs: { type: "button", "aria-label": `${span(l)} 휴가 삭제` }, on: { click: async () => {
      const ok = await app.dialog({ title: "휴가를 삭제할까요?", body: `${span(l)} ${LEAVE_KIND[l.kind]}`, actions: [{ label: "취소", value: false }, { label: "삭제", value: true, primary: true, danger: true }] });
      if (!ok) return;
      if (leaveEditId === l.id) leaveEditId = null;
      saveLeaves(rawLeaves().filter((x) => (x.id || `${x.start}_${x.kind || "full"}`) !== l.id));
      app.toast("휴가를 삭제했습니다");
    } } }));
  const coming = list.filter((l) => l.end >= state.today), past = list.filter((l) => l.end < state.today).reverse();
  const card = setCard("휴가 일정",
    coming.length ? el("ul", { class: "lv-list" }, ...coming.map(row)) : el("p", { class: "setdesc", text: "다가오는 휴가가 없습니다." }),
    past.length ? el("details", { class: "lv-past" }, el("summary", { text: `지난 휴가 ${past.length}건` }), el("ul", { class: "lv-list" }, ...past.map(row))) : null,
    form,
    desc("휴가 시작 3근무일 전부터 업무 매니저가 휴가 중·복귀 직후 마감인 업무를 정리하게 돕고, 휴가 중에는 재촉하지 않고, 복귀 첫날에는 밀린 마감과 회신 대기를 짚어 줍니다. 휴가일은 날짜 줄의 빨간 점과 '직전 미수행'에서 뺍니다."),
    desc("휴가 일정은 연결된 다른 기기에도 같이 적용됩니다. 공휴일은 고려하지 않습니다."));
  card.id = "leave-set";
  return card;
}

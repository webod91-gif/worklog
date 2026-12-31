// 앱 안 업무 매니저 화면 (CLAUDE.md 18장).
//  · '오늘' 블록 제목 아래 한 줄: 시간대·상태에 맞는 말 + [살펴보기](1.16.0에 '정리하기'에서 이름을 바꿈)
//  · [살펴보기]: 상세 보기와 같은 틀(PC 오른쪽 패널 / 아이폰 하단 시트)에서 정할 업무를 한 건씩.
//    복귀 첫날에는 휴가 전부터 회신 대기인 업무도 이어서 보여 주고 회신이 왔는지 확인한다
//  · 설정 > 업무 매니저: 말투, 근무 시간
// 업무 상태는 기존 함수(toggleDone·setDue·applyStatus)로만 바꾼다. 앱을 연 동안에만 말하고 알림은 보내지 않는다.
import { app } from "./app.js?v=95";
import { el, icon } from "./dom.js?v=95";
import { illust } from "./illust.js?v=95";
import { openPanel, closePanel, fillPanel, panelOpen, expandPanel } from "./panel.js?v=95";
import { todayAgenda } from "../core/today.js?v=95";
import { managerSays, managerPrefs, managerKey, moveChoices, hm, tidyLine, tidyEnd, isBackCheck } from "../core/manager.js?v=95";
import { md, addDays, diffDays, weekIdOf } from "../core/dates.js?v=95";
import * as A from "../core/actions.js?v=95";
import { dueSortKey, dueText, timeMin } from "../core/due.js?v=95";
import { lsKey } from "../config.js?v=95";
import { projectOf, linkedSummary } from "../core/projects.js?v=95";
import { isOn } from "../core/modules.js?v=95";
/** 카드 보조 줄: 요청부서, 없으면 딸린 프로젝트 이름, 둘 다 없으면 부서 미정 */
const deptOrProject = (t) => t.department || (projectOf(app.state.data, t) || {}).title || "부서 미정";
import { readLeaves, leaveOn, mdw } from "../core/leave.js?v=95";

// ── 이 기기에만 두는 값: 이따 다시(업무 id → 분), 복귀 첫날 '계속 기다리기'한 업무 id(checked). 날짜가 바뀌면 비운다 ──
// (예전 '쉬는 날'(dayOff)은 v4.14부터 '오늘 휴가로' = settings.leaves로 바뀌어 읽지 않는다)
const LOCAL_KEY = lsKey("worklog.manager");
function readLocal(today) {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
    if (v && v.date === today) return { date: today, snooze: v.snooze || {}, checked: v.checked || [], dayOff: !!v.dayOff };
  } catch (_) { /* 저장소를 못 쓰면 비어 있는 것으로 */ }
  return { date: today, snooze: {}, checked: [], dayOff: false };
}
function writeLocal(v) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(v)); } catch (_) {} }

const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

/** 지금 매니저가 할 말. 이번 주를 보고 있지 않으면 null. */
function current() {
  const { state } = app;
  if (!state.data || state.weekId !== weekIdOf(state.today)) return null;
  const ag = todayAgenda(state.data, state.today);
  const l = readLocal(state.today);
  return { ag, say: managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), snooze: l.snooze, checked: l.checked }) };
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
  const say = managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), snooze: l.snooze, checked: l.checked });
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
      say.action ? el("button", { class: "tb sm pri", text: "살펴보기", attrs: { type: "button" }, on: { click: () => openTidy() } }) : null,
      more));
}

// ── 살펴보기 ──
const isQuiet = () => managerPrefs(app.state.data.settings).tone === "quiet";

/** main.js 되돌리기: 살펴보기에서 완료한 업무를 되돌리면 완료 반응을 지운다(18.5 오해 방지) */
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
  state.tidy = { skipped: new Set(), handled: new Set(), focus: focusId, said: null, lastKind: null, open: null, total: c.say.decide.length, acted: 0, checked: 0, projActed: 0, doneN: 0 };
  openPanel({ label: "살펴보기", onClose: () => { state.tidy = null; app.render(); } });
  renderTidy();
}

/** main.js render()에서 매번 부른다. 살펴보기가 열려 있으면 내용을 새로 채운다. */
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
  const head = [el("div", { class: "dp-kind" }, el("span", { text: "업무 매니저" })), el("h2", { class: "dp-title", text: "살펴보기" })];
  const quiet = isQuiet();
  const say = (text) => text ? el("div", { class: "tdy-say" }, bubble(), el("p", { text, attrs: { role: "status" } })) : null;

  if (!cur) {
    // 미룬 업무·건너뛴 업무가 남아 있으면 '모두 정리'라 하지 않는다(대사안 4.2)
    const snz = readLocal(state.today).snooze;
    const end = tidyEnd({
      snoozedAt: c.say.snoozed.map((t) => snz[t.id]),
      skipped: c.say.decide.filter((t) => T.skipped.has(t.id)).length,
      skippedWait: c.say.decide.filter((t) => T.skipped.has(t.id) && isBackCheck(c.ag, t)).length,
      skippedProj: c.say.decide.filter((t) => T.skipped.has(t.id) && t.type === "project").length,
      acted: T.acted, checked: T.checked, projActed: T.projActed, quiet,
      pending: c.say.decide.filter((t) => T.handled.has(t.id) && t.type !== "project").length,
    });
    // 마지막 동작 반응은 실제로 정리한 동작(완료·날짜·회신 대기)일 때만. 미룸·건너뜀은 끝 화면 문구와 겹친다
    const last = ["done", "move", "wait", "keep", "got", "keepWait", "hold", "resume", "target", "review"].includes(T.lastKind) ? T.said : null;
    fillPanel(head, [say(last),
      el("div", { class: "tdy-fin" }, end.clear ? illust("clear") : null, el("p", { text: end.title }), ...end.notes.map((n) => el("small", { text: n }))),
      el("div", { class: "tdy-acts" }, el("button", { class: "tb pri tdy-big", text: "닫기", attrs: { type: "button" }, on: { click: () => closePanel() } }))]);
    return;
  }
  T.focus = cur.id;
  const idx = Math.min(T.total, Math.max(1, T.total - queue.length + 1));
  const toggleOpen = (k) => { T.open = T.open === k ? null : k; renderTidy(); if (T.open) expandPanel(); };
  // kind: done·move·wait는 정리(acted)로 센다. later는 미룸이라 세지 않는다
  const done = (kind, said, fn) => { T.said = said; T.lastKind = kind; if (kind !== "later") T.acted += 1; T.handled.add(cur.id); T.open = null; T.focus = null; fn(); };
  const skipBtn = () => el("button", { class: "tdy-skip", text: "건너뛰기", attrs: { type: "button" },
    on: { click: () => { T.skipped.add(cur.id); T.open = null; T.focus = null; T.said = tidyLine("skip", { quiet }); T.lastKind = "skip"; renderTidy(); } } });
  const opening = () => say(T.said || (c.ag.leave && c.ag.leave.phase === "before" ? tidyLine("startLeave", { quiet, arg: T.total }) : tidyLine("start", { quiet })));

  if (cur.type === "project") { fillPanel(head, [opening(), ...projectCard(c, cur, idx, done, skipBtn, quiet)]); return; }
  if (isBackCheck(c.ag, cur)) {
    // 복귀 첫날 회신 확인(1.16.0): 휴가 중에 회신이 왔는지 — 받았으면 진행중으로, 아니면 계속 기다리기
    const card = el("div", { class: "tdy-card" },
      el("div", { class: "tdy-top" },
        el("span", { class: "td-tag ct", text: "회신 확인" }),
        el("span", { class: "tdy-n", text: `${idx} / ${Math.max(T.total, idx)}` })),
      el("button", { class: "tdy-ttl", text: cur.title, attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => app.openDetail(cur.id) } }),
      el("p", { class: "tdy-meta", text: `${deptOrProject(cur)} · ${cur.dueDate ? "마감 " + dueText(cur.dueDate, cur.dueTime) : "마감 미정"}` }),
      el("p", { class: "tdy-meta", text: ["휴가 전부터 회신 대기", cur.waitingFor, `대기 ${diffDays(cur.waitingSince, state.today)}일`].filter(Boolean).join(" · ") }));
    const check = (kind) => { T.checked += 1; done(kind, tidyLine(kind, { quiet }), () => {
      if (kind === "got") A.setStatus(cur, "doing", { weekId: state.weekId, today: state.today });
      else { const l = readLocal(state.today); l.checked = [...new Set([...l.checked, cur.id])]; writeLocal(l); }
      app.changed(); app.render();
    }); };
    const acts = el("div", { class: "tdy-acts" },
      el("button", { class: "tb pri tdy-big", text: "회신 받음", attrs: { type: "button", title: "상태를 진행중으로 바꿉니다" }, on: { click: () => check("got") } }),
      el("button", { class: "tb tdy-big", text: "완료 처리", attrs: { type: "button" },
        on: { click: () => { T.checked += 1; done("done", tidyLine("done", { quiet, arg: T.doneN++ }), () => app.toggleDone(cur)); } } }),
      el("button", { class: "tb tdy-big", text: "계속 기다리기", attrs: { type: "button", title: "상태·마감일은 그대로 두고 오늘은 다시 묻지 않습니다" }, on: { click: () => check("keepWait") } }),
      skipBtn());
    fillPanel(head, [opening(), card, acts]);
    return;
  }
  const lv = c.ag.leave && c.ag.leave.phase === "before" ? c.ag.leave : null; // 휴가 전(18.12)
  const pre = lv && cur.dueDate > state.today;
  const over = cur.dueDate < state.today;
  const late = cur.dueDate === state.today && cur.dueTime && timeMin(cur.dueTime) <= nowMin(); // 오늘 마감 시간이 지남(v4.14). 내일 이후 마감엔 해당 없음
  const card = el("div", { class: "tdy-card" },
    el("div", { class: "tdy-top" },
      el("span", { class: "td-tag " + (over || late ? "seal" : "ct"), text: over ? `${diffDays(cur.dueDate, state.today)}일 초과` : late ? "시간 초과"
        : pre ? (cur.dueDate < lv.returnDay ? "휴가 중 마감" : "복귀 직후 마감") : "오늘 마감" }),
      el("span", { class: "tdy-n", text: `${idx} / ${Math.max(T.total, idx)}` })),
    el("button", { class: "tdy-ttl", text: cur.title, attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => app.openDetail(cur.id) } }),
    el("p", { class: "tdy-meta", text: `${deptOrProject(cur)} · 마감 ${dueText(cur.dueDate, cur.dueTime)}` }),
    cur.status === "waiting" ? el("p", { class: "tdy-meta", text: ["회신 대기", cur.waitingFor].filter(Boolean).join(" · ") }) : null);

  const acts = el("div", { class: "tdy-acts" });
  acts.append(el("button", { class: "tb pri tdy-big", text: "완료 처리", attrs: { type: "button" },
    on: { click: () => done("done", tidyLine("done", { quiet, arg: T.doneN++ }), () => app.toggleDone(cur)) } }));

  const move = (d) => {
    // 같은 날로는 옮긴 것이 아니므로 "옮겼다"고 하지 않는다(18.5 오해 방지)
    if (d === cur.dueDate) { T.said = tidyLine("same", { quiet, arg: md(d) }); T.lastKind = "same"; renderTidy(); return; }
    done("move", tidyLine("move", { quiet, arg: md(d) }), () => { A.setDue(cur, d); app.render(); });
  };
  if (pre) {
    // 휴가 전: 마감일 그대로 두기(다른 사람이 처리하거나 날짜를 따로 정해 둔 경우) — 이 휴가 동안 다시 묻지 않는다
    acts.append(el("button", { class: "tb tdy-big", text: "그대로 두기", attrs: { type: "button" },
      on: { click: () => done("keep", tidyLine("keep", { quiet }), () => {
        A.keepThroughLeave(state.data.settings, lv.id, cur.id); app.changed(); app.render();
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
      A.setWaiting(cur, inp.value, { weekId: state.weekId, today: state.today });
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
  acts.append(skipBtn());

  fillPanel(head, [opening(), card, acts]);
  if (T.open) requestAnimationFrame(() => document.querySelector(".tdy-in")?.focus({ preventScroll: true }));
}

/** 직전 진행: 이 프로젝트 주차 기록 중 진행을 적은 가장 최근 주차 */
function lastProgress(id) {
  const all = app.state.data.entries;
  let best = null;
  for (const k in all) {
    if (!k.startsWith(id + "|")) continue;
    const e = all[k];
    if (e && !e.deleted && (e.progress || "").trim() && (!best || e.weekId > best.weekId)) best = e;
  }
  return best;
}
const agoText = (days) => (days <= 0 ? "오늘" : days < 7 ? `${days}일 전` : `${Math.floor(days / 7)}주 전`);

/**
 * ② 멈춘 프로젝트 카드(앱 1.20.0, docs/PROJECT-CONCEPT.md 4.3). 상태는 기존 동작(setStatus·toggleDone·setTarget)으로만 바꾸고,
 * 다음 점검일은 setReviewAfter로 프로젝트에 남긴다(모든 기기에 같이).
 */
function projectCard(c, cur, idx, done, skipBtn, quiet) {
  const { state } = app;
  const T = state.tidy;
  const st = (c.ag.stale || []).find((x) => x.task.id === cur.id) || { reason: "stale", last: state.today, days: 0 };
  const weeks = Math.floor(st.days / 7);
  const prev = lastProgress(cur.id);
  const ls = linkedSummary(state.data, cur.id, state.weekId, state.today);
  const card = el("div", { class: "tdy-card" },
    el("div", { class: "tdy-top" },
      el("span", { class: "td-tag " + (st.reason === "target" ? "seal" : "ct"),
        text: st.reason === "target" ? "목표일 지남" : st.reason === "hold" ? `보류 ${weeks}주째` : `${weeks}주째 기록 없음` }),
      el("span", { class: "tdy-n", text: `${idx} / ${Math.max(T.total, idx)}` })),
    el("button", { class: "tdy-ttl", text: cur.title, attrs: { type: "button", title: "프로젝트 상세 열기" }, on: { click: () => app.openDetail(cur.id) } }),
    el("p", { class: "tdy-meta", text: [cur.targetDate && `목표 ${md(cur.targetDate)}`, `마지막 기록 ${md(st.last)} · ${agoText(diffDays(st.last, state.today))}`].filter(Boolean).join(" · ") }),
    prev ? el("p", { class: "tdy-meta tdy-prev", text: `직전 진행 · ${prev.progress.trim().split("\n")[0].replace(/^- /, "")}` }) : null,
    ls.open ? el("p", { class: "tdy-meta", text: [`딸린 업무 ${ls.open}`, ls.overdue && `마감 초과 ${ls.overdue}`].filter(Boolean).join(" · ") }) : null);

  const ctx = { weekId: state.weekId, today: state.today };
  const act = (kind, said, fn) => { T.projActed += 1; done(kind, said, () => { fn(); app.changed(); app.render(); }); };
  const acts = el("div", { class: "tdy-acts" });
  if (cur.status === "active") {
    // 이번 주 진행 적기: 살펴보기를 닫고 그 프로젝트 상세의 '이번 주' 칸을 연다
    acts.append(el("button", { class: "tb pri tdy-big", text: "이번 주 진행 적기", attrs: { type: "button" },
      on: { click: () => { app.openDetail(cur.id); setTimeout(() => document.querySelector(".dpan .col.current .editable")?.click(), 40); } } }));
  }
  if (st.reason === "target") {
    const b = el("button", { class: "tb tdy-big", text: "목표일 바꾸기", attrs: { type: "button", "aria-haspopup": "dialog" } });
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      app.openDatePicker(b, cur.targetDate, (d) => { if (d && d !== cur.targetDate) act("target", tidyLine("target", { quiet, arg: md(d) }), () => A.setTarget(cur, d)); });
    });
    acts.append(b);
  }
  acts.append(cur.status === "hold"
    ? el("button", { class: "tb pri tdy-big", text: "다시 진행", attrs: { type: "button" }, on: { click: () => act("resume", tidyLine("resume", { quiet }), () => A.setStatus(cur, "active", ctx)) } })
    : el("button", { class: "tb tdy-big", text: "보류로", attrs: { type: "button" }, on: { click: () => act("hold", tidyLine("hold", { quiet }), () => A.setStatus(cur, "hold", ctx)) } }));
  acts.append(el("button", { class: "tb tdy-big", text: "완료 처리", attrs: { type: "button" },
    on: { click: () => { T.projActed += 1; done("done", tidyLine("done", { quiet, arg: T.doneN++ }), () => app.toggleDone(cur)); } } }));
  acts.append(el("button", { class: "tb tdy-big", text: "나중에 다시 보기", attrs: { type: "button", "aria-expanded": String(T.open === "review") },
    on: { click: () => { T.open = T.open === "review" ? null : "review"; renderTidy(); if (T.open) expandPanel(); } } }));
  if (T.open === "review") {
    const review = (d, label = "") => act("review", tidyLine("review", { quiet, arg: `${label ? label + " " : ""}${md(d)}` }), () => A.setReviewAfter(cur, d));
    const box = el("div", { class: "tdy-sub" });
    [["1주 뒤", 7], ["2주 뒤", 14], ["4주 뒤", 28]].forEach(([label, n]) => {
      const d = addDays(state.today, n);
      box.append(el("button", { class: "tb sm", text: `${label} ${md(d)}`, attrs: { type: "button" }, on: { click: () => review(d, label) } }));
    });
    const other = el("button", { class: "tb sm", text: "날짜 고르기", attrs: { type: "button", "aria-haspopup": "dialog" } });
    other.addEventListener("click", (e) => { e.stopPropagation(); app.openDatePicker(other, null, (d) => { if (d && d > state.today) review(d); }); });
    box.append(other);
    acts.append(box);
  }
  acts.append(skipBtn());
  return [card, acts];
}

// ── 설정 > 업무 매니저 ──
export function managerSettingsCard({ setCard, setRow, desc }) {
  const { state } = app;
  const p = managerPrefs(state.data.settings);
  const save = (patch, msg) => {
    const s = state.data.settings;
    A.setManager(s, patch, { tone: p.tone, start: hm(p.start), end: hm(p.end) });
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
    desc("'오늘' 블록에서 오늘 마감·마감 초과인 주간 업무를 챙기고, 완료 처리·날짜 옮기기·회신 대기·이따 다시 중에서 고르게 돕습니다. 앱을 연 동안에만 말하고 알림은 보내지 않습니다. 마감이 아직인 회신 대기와 마감 미정 업무는 재촉하지 않습니다."),
    isOn(state.data, "project") ? desc("진행중인데 3주 넘게 기록이 없거나 목표일이 지난 프로젝트, 6주 넘게 보류로 둔 프로젝트도 오후와 퇴근 전(금요일은 하루 종일)에 짚습니다.") : null,
    desc("말투와 근무 시간은 연결된 다른 기기에도 같이 적용됩니다. '이따 다시'는 이 기기에만 기억합니다."));
  card.id = "mgr-set";
  return card;
}

// ── 휴가 일정 (18.12): settings.leaves, 모든 기기에 같이 적용 ──
const rawLeaves = () => (Array.isArray(app.state.data.settings.leaves) ? app.state.data.settings.leaves.slice() : []);
function saveLeaves(list) {
  const s = app.state.data.settings;
  A.setLeaves(s, list); // 바로잡고 시작일 순으로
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

  // 입력: 시작일 · 종료일 · 종류 · 메모 + [휴가 추가]/[저장] (버튼은 메모 칸 옆, 요청부서 추가 칸과 같은 모양 — 1.20.2)
  const start = app.dateField("lv-start", editing ? editing.start : "", { label: "시작일 고르기" });
  const end = app.dateField("lv-end", editing ? editing.end : "", { label: "종료일 고르기" });
  start.input.placeholder = "시작일"; end.input.placeholder = "종료일(하루면 비움)";
  start.input.setAttribute("aria-label", "휴가 시작일"); end.input.setAttribute("aria-label", "휴가 종료일");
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
    if (!e) { app.toast("종료일을 읽지 못했습니다. 9.25 또는 2026-09-25처럼 입력하세요"); end.input.focus(); return; }
    const item = { id: editing ? editing.id : crypto.randomUUID(), start: s, end: e, kind, memo: memo.value.trim(), ...(editing && editing.keep ? { keep: editing.keep } : {}) };
    leaveEditId = null;
    saveLeaves(editing ? rawLeaves().map((x) => (x.id === editing.id ? item : x)) : [...rawLeaves(), item]);
    app.toast(editing ? "휴가를 수정했습니다" : "휴가를 추가했습니다");
  };
  memo.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); submit(); } });
  const form = el("div", { class: "lv-form" },
    el("div", { class: "lv-dates" }, start, end), kinds,
    el("div", { class: "lv-last" }, memo,
      editing ? el("button", { class: "tb sm", text: "취소", attrs: { type: "button" }, on: { click: () => { leaveEditId = null; app.render(); } } }) : null,
      el("button", { class: "tb sm pri", text: editing ? "저장" : "휴가 추가", attrs: { type: "button" }, on: { click: submit } })));

  const row = (l) => el("li", { class: "lv-row" + (l.id === leaveEditId ? " on" : "") },
    el("div", { class: "lv-txt" }, el("b", { text: span(l) }), el("span", { text: [LEAVE_KIND[l.kind], l.memo].filter(Boolean).join(" · ") })),
    el("button", { class: "tb sm ghost", text: "수정", attrs: { type: "button", "aria-label": `${span(l)} 휴가 수정` }, on: { click: () => { leaveEditId = l.id; app.render(); requestAnimationFrame(() => document.getElementById("leave-set")?.scrollIntoView({ block: "start" })); } } }),
    el("button", { class: "tb sm danger", text: "삭제", attrs: { type: "button", "aria-label": `${span(l)} 휴가 삭제` }, on: { click: async () => {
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
    desc("휴가 일정은 연결된 다른 기기에도 같이 적용됩니다. 휴가 날짜 계산에는 공휴일을 고려하지 않습니다."));
  card.id = "leave-set";
  return card;
}

// 앱 안 업무 매니저 화면 (CLAUDE.md 18장).
//  · '오늘' 블록 제목 아래 한 줄: 시간대·상태에 맞는 말 + [정리하기]
//  · [정리하기]: 상세 보기와 같은 틀(PC 오른쪽 패널 / 아이폰 하단 시트)에서 정할 업무를 한 건씩
//  · 설정 > 업무 매니저: 말투, 근무 시간
// 업무 상태는 기존 함수(toggleDone·setDue·applyStatus)로만 바꾼다. 앱을 연 동안에만 말하고 알림은 보내지 않는다.
import { app } from "./app.js?v=62";
import { el, icon } from "./dom.js?v=62";
import { openPanel, closePanel, fillPanel, panelOpen, expandPanel } from "./panel.js?v=62";
import { todayAgenda } from "../core/today.js?v=62";
import { managerSays, managerPrefs, managerKey, moveChoices, hm } from "../core/manager.js?v=62";
import { md, addDays, diffDays, weekIdOf } from "../core/dates.js?v=62";
import { applyStatus } from "../core/rules.js?v=62";
import { lsKey } from "../config.js?v=62";

// ── 이 기기에만 두는 값: 이따 다시(업무 id → 분), 쉬는 날. 날짜가 바뀌면 비운다 ──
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
  return { ag, say: managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), dayOff: l.dayOff, snooze: l.snooze }) };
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
  const say = managerSays(ag, { now: nowMin(), prefs: managerPrefs(state.data.settings), dayOff: l.dayOff, snooze: l.snooze });
  if (!say) return null;
  const more = el("button", { class: "tb sq mgr-more", attrs: { type: "button", "aria-label": "업무 매니저 메뉴", "aria-haspopup": "menu" } }, icon("i-dots"));
  more.addEventListener("click", async (e) => {
    e.stopPropagation();
    const v = await app.pickMenu(more, [
      { value: "dayoff", label: l.dayOff ? "쉬는 날 되돌리기" : "오늘은 쉬는 날로" },
      { value: "settings", label: "말투·근무 시간 바꾸기" },
    ], null, { width: 200, label: "업무 매니저", plain: true });
    if (v === "dayoff") {
      const cur = readLocal(state.today);
      cur.dayOff = !cur.dayOff; writeLocal(cur);
      app.toast(cur.dayOff ? "오늘은 쉬는 날로 했습니다" : "쉬는 날을 되돌렸습니다");
      app.render();
    } else if (v === "settings") {
      app.setView("settings");
      requestAnimationFrame(() => document.getElementById("mgr-set")?.scrollIntoView({ block: "start" }));
    }
  });
  return el("div", { class: "mgr", attrs: { role: "status", "aria-live": "polite" } },
    bubble(),
    el("div", { class: "mtx" }, el("p", { text: say.text }), say.extra ? el("p", { class: "mx", text: say.extra }) : null),
    el("div", { class: "macts" },
      say.action ? el("button", { class: "tb sm pri", text: "정리하기", attrs: { type: "button" }, on: { click: () => openTidy() } }) : null,
      more));
}

// ── 정리하기 ──
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** focusId: '오늘' 목록에서 누른 업무부터 보여 줄 때 */
export function openTidy(focusId = null) {
  const { state } = app;
  const c = current();
  if (!c || !c.say) return;
  state.detailId = null; state.detailEdit = false;
  state.tidy = { skipped: new Set(), focus: focusId, said: null, open: null, total: c.say.decide.length };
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
  const queue = c.say.decide.filter((t) => !T.skipped.has(t.id));
  const cur = queue.find((t) => t.id === T.focus) || queue[0];
  const head = [el("div", { class: "dp-kind" }, el("span", { text: "업무 매니저" })), el("h2", { class: "dp-title", text: "정리하기" })];
  const say = (text) => el("div", { class: "tdy-say" }, bubble(), el("p", { text, attrs: { role: "status" } }));

  if (!cur) {
    const sn = c.say.snoozed;
    const note = sn.length ? `${hm(Math.min(...sn.map((t) => readLocal(state.today).snooze[t.id])))}에 ${sn.length}건 다시 여쭐게요.`
      : T.skipped.size ? `건너뛴 ${T.skipped.size}건은 '오늘' 목록에 남아 있습니다.` : "정한 업무는 더 묻지 않겠습니다.";
    fillPanel(head, [say(T.said || "오늘 정리 끝."),
      el("div", { class: "tdy-fin" }, el("p", { text: "오늘 정리 끝. 수고하셨습니다." }), el("small", { text: note })),
      el("div", { class: "tdy-acts" }, el("button", { class: "tb pri tdy-big", text: "닫기", attrs: { type: "button" }, on: { click: () => closePanel() } }))]);
    return;
  }
  T.focus = cur.id;
  const over = cur.dueDate < state.today;
  const idx = Math.min(T.total, Math.max(1, T.total - queue.length + 1));
  const card = el("div", { class: "tdy-card" },
    el("div", { class: "tdy-top" },
      el("span", { class: "td-tag " + (over ? "seal" : "ct"), text: over ? `${diffDays(cur.dueDate, state.today)}일 초과` : "오늘 마감" }),
      el("span", { class: "tdy-n", text: `${idx} / ${Math.max(T.total, idx)}` })),
    el("button", { class: "tdy-ttl", text: cur.title, attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => app.openDetail(cur.id) } }),
    el("p", { class: "tdy-meta", text: `${cur.department || "부서 미정"} · 마감 ${md(cur.dueDate)}` }));

  const toggleOpen = (k) => { T.open = T.open === k ? null : k; renderTidy(); if (T.open) expandPanel(); };
  const done = (said, fn) => { T.said = said; T.open = null; T.focus = null; fn(); };
  const acts = el("div", { class: "tdy-acts" });
  acts.append(el("button", { class: "tb pri tdy-big", text: "완료 처리", attrs: { type: "button" },
    on: { click: () => done(pick(["좋습니다. 하나 끝.", "깔끔하네요.", "하나 줄었습니다."]), () => app.toggleDone(cur)) } }));

  acts.append(el("button", { class: "tb tdy-big", text: "날짜 옮기기", attrs: { type: "button", "aria-expanded": String(T.open === "due") }, on: { click: () => toggleOpen("due") } }));
  if (T.open === "due") {
    const box = el("div", { class: "tdy-sub" });
    const move = (d) => {
      // 같은 날로는 옮긴 것이 아니므로 "옮겼다"고 하지 않는다(18.5 오해 방지)
      if (d === cur.dueDate) { T.said = `마감일이 이미 ${md(d)}예요. 다른 날을 골라 보세요.`; renderTidy(); return; }
      done(d > state.today ? `${md(d)}로 옮겼습니다. 그날 다시 챙길게요.` : `${md(d)}로 옮겼습니다.`, () => { app.setDue(cur, d); app.render(); });
    };
    moveChoices(state.today, addDays).forEach(([label, d]) =>
      box.append(el("button", { class: "tb sm", text: `${label} ${md(d)}`, attrs: { type: "button" }, on: { click: () => move(d) } })));
    const other = el("button", { class: "tb sm", text: "날짜 고르기", attrs: { type: "button", "aria-haspopup": "dialog" } });
    other.addEventListener("click", (e) => { e.stopPropagation(); app.openDatePicker(other, cur.dueDate, (d) => { if (d) move(d); }); });
    box.append(other);
    acts.append(box);
  }

  acts.append(el("button", { class: "tb tdy-big", text: "회신 대기로", attrs: { type: "button", "aria-expanded": String(T.open === "wait") }, on: { click: () => toggleOpen("wait") } }));
  if (T.open === "wait") {
    const inp = el("input", { class: "tdy-in", attrs: { type: "text", maxlength: "100", placeholder: "무엇을 기다리나요?", "aria-label": "대기 대상", value: cur.waitingFor || "" } });
    const go = () => done("회신 대기로 둘게요. 기다리는 동안엔 재촉하지 않겠습니다.", () => {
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
    const snooze = (m) => done(`${hm(m)}에 다시 여쭐게요. 마감일은 그대로입니다.`, () => {
      const l = readLocal(state.today); l.snooze[cur.id] = m; writeLocal(l); app.render();
    });
    const box = el("div", { class: "tdy-sub" });
    if (a < 24 * 60) box.append(el("button", { class: "tb sm", text: `1시간 뒤 ${hm(a)}`, attrs: { type: "button" }, on: { click: () => snooze(a) } }));
    if (b > a) box.append(el("button", { class: "tb sm", text: `퇴근 1시간 전 ${hm(b)}`, attrs: { type: "button" }, on: { click: () => snooze(b) } }));
    if (!box.children.length) box.append(el("span", { class: "tdy-meta", text: "오늘은 더 미룰 시간이 없습니다. 날짜를 옮기세요." }));
    acts.append(box);
  }
  acts.append(el("button", { class: "tdy-skip", text: "건너뛰기", attrs: { type: "button" },
    on: { click: () => { T.skipped.add(cur.id); T.open = null; T.focus = null; T.said = "다음 업무로 넘어갈게요."; renderTidy(); } } }));

  fillPanel(head, [say(T.said || "하나씩 정해 볼게요. 끝내든, 날짜를 옮기든 괜찮습니다."), card, acts]);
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
    desc("'오늘' 블록에서 오늘 마감·밀린 주간 업무를 챙기고, 끝내거나 날짜를 옮기도록 권합니다. 앱을 연 동안에만 말하고 알림은 보내지 않습니다. 회신 대기와 마감 미정 업무는 재촉하지 않습니다."),
    desc("말투와 근무 시간은 연결된 다른 기기에도 같이 적용됩니다. '이따 다시'와 '쉬는 날'은 이 기기에만 기억합니다."));
  card.id = "mgr-set";
  return card;
}

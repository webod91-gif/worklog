// 메모 편집기 (CLAUDE.md 4.5, 11장 "메모 편집기", 8.6 예외)
// - 데스크톱·아이패드 가로: 오른쪽 패널(폭 360~720 드래그 조절), 왼쪽 주간 화면은 그대로 보인다.
// - 아이폰·아이패드 세로: 전체 화면 시트.
// - 모양(v4.4): 괘선 없는 미색 백지. 날짜 머리(12월 15일 화요일 · 회의, 눌러서 바꿈) → 큰 제목 →
//   접힌 한 줄(관련 업무 N · 후속 업무 N ▾ | + 후속 업무 추가) → 본문.
//   크게 보기는 오른쪽 위 화살표 버튼(1.21.6), 삭제는 그 옆 빨간 휴지통. 업무를 연결·추가하면 그 업무명에 형광펜을 한 번 긋는다.
// - 입력은 바로 기록에 반영(자동 저장). 원격 저장은 입력이 10초 멈추거나 닫을 때.
// - 편집 중인 메모에 다른 기기 변경이 들어오면 덮어쓰지 않고, 닫을 때 어느 쪽을 남길지 묻는다.
import { app } from "./app.js?v=95";
import { el, icon, dialog, toast } from "./dom.js?v=95";
import { weekIdOf } from "../core/dates.js?v=95";
import { autoNoteTitle, defaultNoteDate, noteDateOptions, isEmptyNote, joinNoteBodies, listEnter } from "../core/notes.js?v=95";
import { isOn, noteKinds, noteKindLabel, noteKindsShown, defaultNoteKind } from "../core/modules.js?v=95";
import { isStruck } from "../core/rules.js?v=95";
import * as A from "../core/actions.js?v=95";
import { soleNoteProject } from "../core/projects.js?v=95";
import { openLinkPicker } from "./link-picker.js?v=95";

const IDLE_SYNC_MS = 10000;
const WIDTH_KEY = "worklog.noteWidth"; // 패널 폭(화면 배치 값만, 개인 정보 아님)
let cur = null; // { id, draft, panel, els, lastWriteAt, lastTypeAt, remote, saveT }

export function noteEditorOpen() { return !!cur; }

/** 입력이 10초 멈췄으면 원격 동기화를 허용한다. */
export function noteEditorCanApply() {
  return !cur || Date.now() - cur.lastTypeAt >= IDLE_SYNC_MS;
}

/** 원격 변경이 들어올 때(onData 직전) 호출. 편집 중인 메모가 다른 기기에서 바뀌었으면 기억해 둔다. */
export function noteEditorRemote(newData) {
  if (!cur) return;
  const rn = newData.notes && newData.notes[cur.id];
  if (!rn || !cur.lastWriteAt || rn.updatedAt <= cur.lastWriteAt) return;
  const e = cur.els;
  const differs = rn.deleted || rn.body !== e.body.value || (rn.title || "") !== e.title.value || rn.kind !== cur.kind || rn.date !== cur.date;
  if (differs) cur.remote = JSON.parse(JSON.stringify(rn));
}

function note() {
  return (cur && app.state.data.notes[cur.id]) || (cur && cur.draft);
}
function inserted() { return !!app.state.data.notes[cur.id]; }

/** 편집기 열기. n이 없으면 보고 있는 주차에 새 메모. pre: 입력줄에서 고른 { kind, date, title }. view: 상세에서 돌아올 때 보던 모습 { full, top } */
export function openNoteEditor(n, pre = null, view = null) {
  if (cur) {
    if (n && cur.id === n.id) { cur.els.body.focus(); return; }
    closeNoteEditor().then(() => openNoteEditor(n, pre, view));
    return;
  }
  const { state } = app;
  const now = new Date().toISOString();
  let draft = null;
  if (!n) {
    const weekId = state.weekId || weekIdOf(state.today);
    draft = { id: crypto.randomUUID(), weekId, date: (pre && pre.date) || defaultNoteDate(weekId, state.today), kind: (pre && pre.kind) || defaultNoteKind(state.data),
      title: (pre && pre.title) || "", body: "", relatedTaskIds: [], createdAt: now, updatedAt: now, deleted: false };
  }
  const nn = n || draft;
  cur = { id: nn.id, draft, kind: nn.kind || "meeting", date: nn.date, metaOpen: false, lastWriteAt: n ? n.updatedAt : null, lastTypeAt: 0, remote: null, saveT: null };
  build(nn);
  if (draft && draft.title) { persist(); app.changed(); } // 입력줄에 제목을 적고 열었으면 본문이 비어도 남긴다
  app.closeMenu();
  // 새 메모(본문이 빈 메모)는 열자마자 본문에 커서 — 회의가 시작되면 바로 받아 적는다(4.5).
  // 내용이 있는 메모는 어느 메모든 늘 맨 위부터 보여 준다(커서를 끝에 두면 긴 메모만 맨 아래로 내려가 보인다).
  const b = cur.els.body;
  grow();
  if (view) { // 업무 칸을 펼치고 있던 자리로
    cur.metaOpen = true;
    refreshNoteEditor();
    if (view.full) toggleFull();
  }
  cur.els.scroll.scrollTop = view ? view.top : 0;
  if (!b.value && !view) b.focus({ preventScroll: true });
  else { const sc = cur.els.scroll; sc.tabIndex = -1; sc.focus({ preventScroll: true }); } // 키보드는 띄우지 않고 포커스만 메모 안으로
}

const WD_LONG = ["일", "월", "화", "수", "목", "금", "토"];
/** "12월 15일 화요일" */
function longDay(d) {
  const [y, m, dd] = d.split("-").map(Number);
  return `${m}월 ${dd}일 ${WD_LONG[new Date(y, m - 1, dd).getDay()]}요일`;
}

function build(n) {
  const { state } = app;
  const els = {};
  const panel = el("div", { class: "ne-panel", attrs: { role: "dialog", "aria-label": "메모" } });

  // 상단: 메모 삭제(빨간 휴지통, 확인 창을 거친다) · 크게 보기(화살표) · 닫기. 아이폰·아이패드 세로는 늘 전체 화면이라 화살표를 두지 않는다(CSS)
  els.full = el("button", { class: "ne-more ne-full", attrs: { type: "button" }, on: { click: () => toggleFull() } });
  const del = el("button", { class: "ne-more ne-del", attrs: { type: "button", title: "메모 삭제", "aria-label": "메모 삭제" }, on: { click: () => deleteNote() } }, icon("i-trash"));
  const close = el("button", { class: "tb sm ne-close", text: "닫기", attrs: { type: "button" }, on: { click: () => closeNoteEditor() } });
  const top = el("div", { class: "ne-top" }, close, el("span", { class: "ne-sp" }), del, els.full);

  // 날짜 머리: 12월 15일 화요일 · 회의 (눌러서 바꿈). 다른 주차면 "· 12월 3주차에 기록됩니다"
  els.date = el("button", { class: "ne-pick ne-date", attrs: { type: "button", "aria-haspopup": "menu" }, on: { click: () => pickDate() } });
  els.kind = el("button", { class: "ne-pick ne-kind", attrs: { type: "button", "aria-haspopup": "menu" }, on: { click: () => pickKind() } });
  const tw = weekIdOf(state.today);
  els.week = el("span", { class: "ne-week", text: n.weekId !== tw ? `${app.shortWeek(n.weekId)}에 기록됩니다` : "" });
  els.week.hidden = n.weekId === tw;
  const day = el("div", { class: "ne-day" }, els.date, el("i", { class: "ne-dot", attrs: { "aria-hidden": "true" } }), els.kind, els.week);

  els.title = el("textarea", { class: "ne-title", attrs: { rows: "1", "aria-label": "제목", maxlength: "200", placeholder: "제목" } });
  els.title.value = n.title || "";
  els.title.addEventListener("input", () => {
    if (/\n/.test(els.title.value)) els.title.value = els.title.value.replace(/\n+/g, " ");
    typed(); write({ title: els.title.value }); growTitle();
  });
  els.title.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); els.body.focus(); } });

  // 접힌 한 줄: 관련 업무 N · 후속 업무 N ▾  |  + 후속 업무 추가
  els.meta = el("button", { class: "ne-meta", attrs: { type: "button" }, on: { click: () => toggleMeta() } });
  let pickedText = "";
  const addFollow = el("button", { class: "ne-fu", text: "+ 후속 업무 추가", attrs: { type: "button" },
    on: { pointerdown: () => { pickedText = selectedText(); }, click: () => { const t = pickedText || selectedText(); pickedText = ""; openFollowUp(t); } } });
  const metaRow = el("div", { class: "ne-metarow" }, els.meta, addFollow);
  els.rel = el("div", { class: "ne-rel" });
  els.follow = el("div", { class: "ne-follow" });
  els.metaBox = el("div", { class: "ne-metabox" }, els.rel, els.follow);

  els.body = el("textarea", { class: "ne-body", attrs: { "aria-label": "본문", placeholder: "생각나는 것을 적어 두세요." } });
  els.body.value = n.body || "";
  els.body.addEventListener("input", () => { typed(); write({ body: els.body.value }); grow(); });
  els.body.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    const r = listEnter(els.body.value, els.body.selectionStart);
    if (!r || els.body.selectionStart !== els.body.selectionEnd) return;
    e.preventDefault();
    els.body.value = r.value;
    els.body.setSelectionRange(r.pos, r.pos);
    typed(); write({ body: els.body.value }); grow();
  });

  els.status = el("div", { class: "ne-status", attrs: { "aria-live": "polite" } });
  // 스크롤은 한 곳(.ne-scroll)에서만 한다. 본문은 내용만큼 늘어난다.
  els.scroll = el("div", { class: "ne-scroll" }, el("div", { class: "ne-page" }, day, els.title, metaRow, els.metaBox, els.body));

  const resize = el("div", { class: "ne-resize", attrs: { title: "끌어서 폭 조절", "aria-hidden": "true" } });
  resize.addEventListener("pointerdown", startResize);

  panel.append(resize, top, els.scroll, els.status);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.querySelector(".dlg-back") && !document.querySelector(".rowmenu")) { e.preventDefault(); closeNoteEditor(); }
  });
  document.body.append(panel);
  document.body.classList.add("ne-open");
  const w = Number(localStorage.getItem(WIDTH_KEY));
  if (w >= 360 && w <= 720) document.documentElement.style.setProperty("--ne-w", w + "px");
  cur.panel = panel;
  cur.els = els;
  fitViewport();
  if (window.visualViewport) { window.visualViewport.addEventListener("resize", fitViewport); window.visualViewport.addEventListener("scroll", fitViewport); }
  window.addEventListener("resize", fitViewport);
  paintHead();
  paintFull();
  growTitle();
  grow();
  refreshNoteEditor();
  setStatus(n.updatedAt && inserted() ? "saved" : "", n.updatedAt);
}

function paintHead() {
  cur.els.date.textContent = longDay(cur.date);
  cur.els.date.setAttribute("aria-label", `날짜: ${longDay(cur.date)}. 바꾸기`);
  const d = app.state.data;
  const label = noteKindLabel(d, cur.kind);
  cur.els.kind.textContent = label;
  cur.els.kind.setAttribute("aria-label", `종류: ${label}. 바꾸기`);
  // 종류를 하나만 쓰면(자유 메모) 날짜 머리에 종류를 두지 않는다. 숨긴 종류의 옛 메모는 그 이름을 보인다
  const solo = !noteKindsShown(d) && noteKinds(d)[0].value === cur.kind;
  cur.els.kind.hidden = solo;
  if (cur.els.kind.previousSibling) cur.els.kind.previousSibling.hidden = solo;
}

async function pickDate() {
  const n = note();
  const items = noteDateOptions(n.weekId).map((o) => ({ value: o.value, label: longDay(o.value) }));
  const v = await app.pickMenu(cur.els.date, items, cur.date, { width: 190, label: "날짜", plain: true });
  if (!v || !cur || v === cur.date) return;
  cur.date = v; paintHead(); write({ date: v });
}

async function pickKind() {
  const items = noteKinds(app.state.data);
  const v = await app.pickMenu(cur.els.kind, items, cur.kind, { width: 140, label: "종류", plain: true });
  if (!v || !cur || v === cur.kind) return;
  cur.kind = v; paintHead(); write({ kind: v });
}

/** 크게 보기 ↔ 패널로 보기. 폭이 바뀌면 줄바꿈도 달라지므로 제목·본문 높이를 다시 잰다. */
function toggleFull() {
  cur.panel.classList.toggle("full");
  paintFull();
  growTitle();
  grow();
}
function paintFull() {
  const full = cur.panel.classList.contains("full");
  const label = full ? "패널로 보기" : "크게 보기";
  cur.els.full.replaceChildren(icon(full ? "i-shrink" : "i-expand"));
  cur.els.full.title = label;
  cur.els.full.setAttribute("aria-label", label);
}

function toggleMeta() {
  const n = note();
  const hasAny = (n.relatedTaskIds || []).length || app.state.data.tasks.some((t) => !t.deleted && t.sourceNoteId === cur.id);
  if (!hasAny) { pickTasks(); return; } // 연결된 것이 없으면 바로 고르기 창
  cur.metaOpen = !cur.metaOpen;
  refreshNoteEditor();
}

function selectedText() {
  const b = cur && cur.els.body;
  if (!b) return "";
  return b.value.slice(b.selectionStart, b.selectionEnd).replace(/^\s*-\s+/gm, "").replace(/\s+/g, " ").trim();
}

function typed() { cur.lastTypeAt = Date.now(); }

/** 입력을 기록에 반영. 새 메모는 내용이 생기는 순간 기록에 넣는다. */
function write(fields) {
  if (!cur) return;
  const n = note();
  A.updateNote(n, fields);
  cur.lastWriteAt = n.updatedAt;
  if (!inserted() && !isEmptyNote(n)) app.state.data.notes[n.id] = n;
  setStatus("saving");
  clearTimeout(cur.saveT);
  cur.saveT = setTimeout(() => { app.changed(); setStatus("saved"); }, 400);
}

function persist() {
  const n = note();
  if (!inserted()) { n.updatedAt = new Date().toISOString(); cur.lastWriteAt = n.updatedAt; app.state.data.notes[n.id] = n; }
  return app.state.data.notes[n.id];
}

function setStatus(kind, at = null) {
  if (!cur) return;
  const s = cur.els.status;
  if (app.C.ctl.mode === "sample") { s.textContent = "샘플 — 저장되지 않음"; return; }
  const d = at ? new Date(at) : new Date();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  s.textContent = kind === "saving" ? "저장 중…" : kind === "saved" ? `${hm}에 저장됨` : "";
}

/** 관련 업무·후속 업무 목록을 다시 그린다(다른 화면 변경 후에도 호출). */
export function refreshNoteEditor() {
  if (!cur || !cur.panel) return;
  const { state } = app;
  const n = note();
  if (inserted() && state.data.notes[cur.id].deleted && !cur.remote) { teardown(); toast("다른 기기에서 삭제된 메모라 편집기를 닫았습니다"); return; }
  const tasks = state.data.tasks;
  // 끈 구분의 업무는 관련 업무에서 보이지 않는다(연결은 그대로 둔다, 1.18.0)
  const linked = (n.relatedTaskIds || []).map((id) => tasks.find((t) => t.id === id)).filter((t) => t && !t.deleted && isOn(state.data, t.type));
  const follows = tasks.filter((t) => !t.deleted && t.sourceNoteId === cur.id);

  // 접힌 한 줄
  const m = cur.els.meta;
  m.textContent = "";
  const any = linked.length || follows.length;
  if (!any) { cur.metaOpen = false; m.append("관련 업무 연결"); }
  else {
    m.append("관련 업무 ", el("b", { text: String(linked.length) }));
    if (follows.length) m.append(" · 후속 업무 ", el("b", { text: String(follows.length) }));
  }
  m.append(el("span", { class: "ne-chev", text: cur.metaOpen ? "▴" : "▾", attrs: { "aria-hidden": "true" } }));
  m.setAttribute("aria-expanded", String(cur.metaOpen));

  // 펼친 상자
  cur.els.metaBox.hidden = !cur.metaOpen;
  const rel = cur.els.rel;
  rel.textContent = "";
  rel.append(el("span", { class: "lab", text: "관련 업무" }));
  const chips = el("div", { class: "ne-chips" });
  linked.forEach((t) => chips.append(withFlash(taskChip(t), t.id)));
  chips.append(el("button", { class: "link addlink", text: "+ 연결", attrs: { type: "button" }, on: { click: () => pickTasks() } }));
  rel.append(chips);

  const fol = cur.els.follow;
  fol.textContent = "";
  fol.hidden = !follows.length;
  if (follows.length) {
    fol.append(el("span", { class: "lab", text: "후속 업무" }));
    const list = el("div", { class: "ne-flist" });
    follows.forEach((t) => list.append(withFlash(el("button", { class: "ne-fitem", attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => gotoTask(t) } },
      titleText(t, t.status === "done"), app.statusBadge(t)), t.id)));
    fol.append(list);
  }
}

/** 방금 연결·추가한 업무를 펼쳐 보이고 업무명에 형광펜을 한 번 긋는다(입력줄로 추가할 때와 같은 표시). */
const FLASH_MS = 2200;
function flashTasks(ids) {
  if (!cur || !ids.length) return;
  const flash = { ids: new Set(ids), at: Date.now() };
  cur.flash = flash;
  cur.metaOpen = true;
  refreshNoteEditor();
  cur.els.metaBox.querySelector(".flash")?.scrollIntoView({ block: "nearest" });
  setTimeout(() => {
    if (!cur || cur.flash !== flash) return;
    cur.flash = null;
    cur.els.metaBox.querySelectorAll(".flash").forEach((n) => n.classList.remove("flash"));
  }, FLASH_MS);
}
/** 긋는 동안 목록이 다시 그려져도 처음부터 다시 긋지 않고 이어서 보인다. */
function withFlash(node, id) {
  if (cur.flash && cur.flash.ids.has(id)) {
    node.classList.add("flash");
    node.style.setProperty("--hl-at", `${cur.flash.at - Date.now()}ms`);
  }
  return node;
}

// 한 겹 더 감싸 글자를 인라인으로 둔다: 업무명이 두 줄로 꺾여도 형광펜·취소선이 줄마다 그어진다
function titleText(t, struck) {
  const s = app.struckText(t.title, t.id, struck);
  s.classList.add("ne-tt");
  return el("span", {}, s);
}
function taskChip(t) {
  const struck = t.type === "recurring" ? t.status === "stopped" : isStruck(t);
  return el("button", { class: "ne-chip", attrs: { type: "button", title: "업무 상세 열기" }, on: { click: () => gotoTask(t) } },
    el("span", { class: "ne-ck", text: app.TYPE_KO[t.type] }), titleText(t, struck));
}

/** 업무 상세를 연다. 메모와 같은 자리를 쓰므로 메모를 닫고 열되, 상세 위쪽 [메모로 돌아가기]로 보던 모습 그대로 돌아온다. */
function gotoTask(t) {
  app.openDetail(t.id, { back: { noteId: cur.id, full: cur.panel.classList.contains("full"), top: cur.els.scroll.scrollTop } });
}

function pickTasks() {
  const n = persist();
  const before = new Set(n.relatedTaskIds || []);
  openLinkPicker({ kind: "task", title: "관련 업무 연결", sub: n.title || autoNoteTitle(n, app.state.data.settings),
    isLinked: (id) => (n.relatedTaskIds || []).includes(id),
    toggle: (id) => { app.toggleLinkData(n, id); cur.lastWriteAt = n.updatedAt; },
    onClose: () => { app.changed(); flashTasks((n.relatedTaskIds || []).filter((id) => !before.has(id))); } });
}

/** [후속 업무 추가]: 주간 업무 추가 창. 고른 본문 텍스트를 업무 내용에 미리 채운다. */
function openFollowUp(prefill) {
  const n = persist();
  app.changed();
  app.openFormSheet("adhoc", null, {
    heading: "후속 업무 추가",
    sub: `출처: ${n.title || autoNoteTitle(n, app.state.data.settings)} · ${app.shortWeek(app.state.weekId)} 주간 업무로 등록됩니다`,
    prefill: { title: prefill },
    extra: { sourceNoteId: n.id },
    projectId: soleNoteProject(app.state.data, n), // 관련 업무에 프로젝트가 하나면 미리 고른다(PROJECT-CONCEPT ①)
    focus: prefill ? "input[name=department]" : ".tf-title",
    onDone: (t) => {
      toast("후속 업무를 추가했습니다");
      if (!cur) return;
      // 아이폰·아이패드 세로는 키보드가 표시한 자리를 가리지 않게 본문에 커서를 놓지 않는다
      if (!isSheet()) cur.els.body.focus({ preventScroll: true });
      if (t) flashTasks([t.id]);
    },
  });
}

async function deleteNote() {
  const n = note();
  const ok = await dialog({ title: "메모를 삭제할까요?", body: "후속 업무는 그대로 남고 출처 연결만 사라집니다.", dismissValue: false,
    actions: [{ label: "취소", value: false }, { label: "삭제", value: true, danger: true }] });
  if (!ok || !cur) return;
  if (inserted()) A.deleteNote(n);
  teardown();
  app.render();
  toast("메모를 삭제했습니다");
}

/** 편집기를 닫는다. 다른 기기 변경과 겹쳤으면 먼저 고르게 한다. → Promise */
export async function closeNoteEditor() {
  if (!cur) return;
  clearTimeout(cur.saveT);
  const c = cur;
  if (c.remote && inserted()) {
    const mine = { title: c.els.title.value, body: c.els.body.value, kind: c.kind, date: c.date };
    const r = c.remote;
    const choice = await dialog({
      title: "다른 기기에서 수정된 메모가 있습니다",
      body: r.deleted ? "이 메모가 다른 기기에서 삭제되었습니다. 이 기기에서 쓴 내용을 남길까요?"
        : "이 편집기를 연 동안 다른 기기에서 같은 메모를 고쳤습니다. 어느 내용을 남길지 고르세요.",
      dismissValue: "mine",
      actions: r.deleted
        ? [{ label: "삭제 반영", value: "theirs" }, { label: "이 기기 내용 유지", value: "mine", primary: true }]
        : [{ label: "다른 기기 내용으로 바꾸기", value: "theirs" }, { label: "두 내용 모두 남기기", value: "both" }, { label: "이 기기 내용 유지", value: "mine", primary: true }],
    });
    if (cur !== c) return;
    const n = note();
    const now = new Date().toISOString();
    if (choice === "theirs") Object.assign(n, r);
    else if (choice === "both") Object.assign(n, mine, { body: joinNoteBodies(mine.body, r.body), deleted: false });
    else Object.assign(n, mine, { deleted: false });
    if (choice !== "theirs") n.updatedAt = now;
  }
  if (inserted()) {
    const n = note();
    if (!n.deleted) {
      if (isEmptyNote(n)) A.deleteNote(n);
      else if (!(n.title || "").trim()) A.updateNote(n, { title: autoNoteTitle(n, app.state.data.settings) });
    }
  }
  teardown();
  app.render();
  app.C.syncNow();
}

function teardown() {
  if (!cur) return;
  clearTimeout(cur.saveT);
  if (window.visualViewport) { window.visualViewport.removeEventListener("resize", fitViewport); window.visualViewport.removeEventListener("scroll", fitViewport); }
  window.removeEventListener("resize", fitViewport);
  cur.panel.remove();
  unlockPage();
  document.body.classList.remove("ne-open");
  cur = null;
  app.changed();
}

/** 본문 칸을 내용만큼 늘린다. 입력 줄이 화면 아래로 내려가면 스크롤을 따라 내린다. */
function grow() {
  if (!cur) return;
  const b = cur.els.body, sc = cur.els.scroll;
  const keep = sc.scrollTop;
  b.style.flex = "none"; // 늘어난 칸 높이가 아니라 내용 높이를 재기 위해 잠시 끈다
  b.style.height = "auto";
  const h = b.scrollHeight;
  b.style.flex = "";
  b.style.height = h + "px";
  sc.scrollTop = keep;
  if (document.activeElement === b && b.selectionEnd === b.value.length) {
    const bottom = b.offsetTop + b.offsetHeight + 8;
    if (bottom > sc.scrollTop + sc.clientHeight) sc.scrollTop = bottom - sc.clientHeight;
  }
}

function growTitle() {
  if (!cur) return;
  const t = cur.els.title;
  t.style.height = "auto";
  t.style.height = t.scrollHeight + "px";
}

const isSheet = () => window.matchMedia("(max-width:1023px)").matches;

// 아이폰·아이패드 세로: 전체 화면 시트. 뒤 화면이 함께 스크롤되지 않게 고정하고,
// 키보드가 올라오면 보이는 영역(visualViewport)에 시트를 맞춰 입력 줄이 가려지지 않게 한다.
let lockY = null;
function lockPage() {
  if (lockY != null) return;
  lockY = window.scrollY;
  Object.assign(document.body.style, { position: "fixed", top: `-${lockY}px`, left: "0", right: "0", width: "100%" });
}
function unlockPage() {
  if (lockY == null) return;
  Object.assign(document.body.style, { position: "", top: "", left: "", right: "", width: "" });
  window.scrollTo(0, lockY);
  lockY = null;
}
function fitViewport() {
  if (!cur) return;
  const vv = window.visualViewport;
  if (!isSheet()) { unlockPage(); cur.panel.style.height = ""; cur.panel.style.top = ""; return; }
  lockPage();
  if (!vv) return;
  cur.panel.style.height = vv.height + "px";
  cur.panel.style.top = vv.offsetTop + "px";
  grow();
}

function startResize(e) {
  e.preventDefault();
  const move = (ev) => {
    const w = Math.max(360, Math.min(720, window.innerWidth - ev.clientX));
    document.documentElement.style.setProperty("--ne-w", w + "px");
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--ne-w"), 10);
    if (w) localStorage.setItem(WIDTH_KEY, String(w));
    if (cur) { growTitle(); grow(); } // 폭이 바뀌면 줄 수도 달라진다
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

// 회의·연수 메모 편집기 (CLAUDE.md 4.5, 11장 "회의·연수 메모 편집기", 8.6 예외)
// - 데스크톱·아이패드 가로: 오른쪽 패널(폭 360~720 드래그 조절), 왼쪽 주간 화면은 그대로 보인다.
// - 아이폰·아이패드 세로: 전체 화면 시트.
// - 입력은 바로 기록에 반영(자동 저장). 원격 저장은 입력이 10초 멈추거나 닫을 때.
// - 편집 중인 메모에 다른 기기 변경이 들어오면 덮어쓰지 않고, 닫을 때 어느 쪽을 남길지 묻는다.
import { app } from "./app.js?v=25";
import { el, icon, dialog, toast } from "./dom.js?v=25";
import { weekIdOf } from "../core/dates.js?v=25";
import { NOTE_KIND, autoNoteTitle, defaultNoteDate, noteDateOptions, isEmptyNote, joinNoteBodies, listEnter } from "../core/notes.js?v=25";
import { isStruck } from "../core/rules.js?v=25";
import { openLinkPicker } from "./link-picker.js?v=25";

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
  const differs = rn.deleted || rn.body !== e.body.value || (rn.title || "") !== e.title.value || rn.kind !== cur.kind || rn.date !== e.date.value;
  if (differs) cur.remote = JSON.parse(JSON.stringify(rn));
}

function note() {
  return (cur && app.state.data.notes[cur.id]) || (cur && cur.draft);
}
function inserted() { return !!app.state.data.notes[cur.id]; }

/** 편집기 열기. n이 없으면 보고 있는 주차에 새 메모. */
export function openNoteEditor(n) {
  if (cur) {
    if (n && cur.id === n.id) { cur.els.body.focus(); return; }
    closeNoteEditor().then(() => openNoteEditor(n));
    return;
  }
  const { state } = app;
  const now = new Date().toISOString();
  let draft = null;
  if (!n) {
    const weekId = state.weekId || weekIdOf(state.today);
    draft = { id: crypto.randomUUID(), weekId, date: defaultNoteDate(weekId, state.today), kind: "meeting", title: "", body: "",
      relatedTaskIds: [], createdAt: now, updatedAt: now, deleted: false };
  }
  const nn = n || draft;
  cur = { id: nn.id, draft, kind: nn.kind || "meeting", lastWriteAt: n ? n.updatedAt : null, lastTypeAt: 0, remote: null, saveT: null };
  build(nn);
  app.closeMenu();
  // 열자마자 본문에 커서 — 회의가 시작되면 바로 받아 적는다(4.5)
  const b = cur.els.body;
  b.focus();
  b.setSelectionRange(b.value.length, b.value.length);
  grow();
}

function build(n) {
  const { state } = app;
  const els = {};
  const panel = el("div", { class: "ne-panel", attrs: { role: "dialog", "aria-label": "회의·연수 메모" } });

  // 상단: 종류 · 날짜 · 크게 보기 · 닫기
  els.kinds = el("div", { class: "segs ne-kind", attrs: { role: "radiogroup", "aria-label": "종류" } });
  Object.entries(NOTE_KIND).forEach(([k, l]) => els.kinds.append(el("button", {
    class: "seg" + (n.kind === k ? " on" : ""), text: l, attrs: { type: "button", role: "radio", "aria-checked": String(n.kind === k), "data-k": k },
    on: { click: () => setKind(k) } })));
  els.date = el("select", { class: "ne-date", attrs: { "aria-label": "날짜" } });
  noteDateOptions(n.weekId).forEach((o) => { const op = el("option", { attrs: { value: o.value }, text: o.label }); if (o.value === n.date) op.selected = true; els.date.append(op); });
  els.date.addEventListener("change", () => { write({ date: els.date.value }); updatePlaceholder(); });
  const bigBtn = el("button", { class: "tb sm ne-big", text: "크게 보기", attrs: { type: "button" },
    on: { click: () => { const full = panel.classList.toggle("full"); bigBtn.textContent = full ? "패널로 보기" : "크게 보기"; } } });
  const top = el("div", { class: "ne-top" }, els.kinds, els.date, el("span", { class: "ne-sp" }), bigBtn,
    el("button", { class: "tb sm ne-close", text: "닫기", attrs: { type: "button" }, on: { click: () => closeNoteEditor() } }));

  // 다른 주차에 기록되는지 안내
  const tw = weekIdOf(state.today);
  els.week = el("div", { class: "ne-week", text: n.weekId !== tw ? `${app.fullWeek(n.weekId)}에 기록됩니다` : "" });
  els.week.hidden = n.weekId === tw;

  els.title = el("input", { class: "ne-title", attrs: { type: "text", "aria-label": "제목", maxlength: "200" } });
  els.title.value = n.title || "";
  els.title.addEventListener("input", () => { typed(); write({ title: els.title.value }); });
  els.title.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); els.body.focus(); } });

  els.body = el("textarea", { class: "ne-body", attrs: { "aria-label": "본문", placeholder: "내용을 바로 적으세요. '- '로 시작하면 다음 줄도 목록으로 이어집니다." } });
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

  // 하단: 관련 업무 · 후속 업무 · [후속 업무 추가] · 저장 상태
  els.rel = el("div", { class: "ne-rel" });
  els.follow = el("div", { class: "ne-follow" });
  let pickedText = "";
  const addFollow = el("button", { class: "tb sm pri", text: "후속 업무 추가", attrs: { type: "button" },
    on: { pointerdown: () => { pickedText = selectedText(); }, click: () => { const t = pickedText || selectedText(); pickedText = ""; openFollowUp(t); } } });
  els.status = el("span", { class: "ne-status", attrs: { "aria-live": "polite" } });
  const del = el("button", { class: "link ne-del", text: "메모 삭제", attrs: { type: "button" }, on: { click: () => deleteNote() } });
  // 스크롤은 한 곳(.ne-scroll)에서만 한다. 본문은 내용만큼 늘어나고, 아래 버튼 줄은 고정.
  els.scroll = el("div", { class: "ne-scroll" }, els.week, els.title, els.body, el("div", { class: "ne-foot" }, els.rel, els.follow));
  const actions = el("div", { class: "ne-actions" }, addFollow, del, el("span", { class: "ne-sp" }), els.status);

  const resize = el("div", { class: "ne-resize", attrs: { title: "끌어서 폭 조절", "aria-hidden": "true" } });
  resize.addEventListener("pointerdown", startResize);

  panel.append(resize, top, els.scroll, actions);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.querySelector(".dlg-back")) { e.preventDefault(); closeNoteEditor(); }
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
  updatePlaceholder();
  grow();
  refreshNoteEditor();
  setStatus(n.updatedAt && inserted() ? "saved" : "");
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
  Object.assign(n, fields);
  n.updatedAt = new Date().toISOString();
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

function setKind(k) {
  cur.kind = k;
  cur.els.kinds.querySelectorAll(".seg").forEach((b) => { const on = b.dataset.k === k; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  write({ kind: k });
  updatePlaceholder();
}

function updatePlaceholder() {
  const n = note();
  cur.els.title.placeholder = `제목 (비워두면 "${autoNoteTitle({ date: cur.els.date.value || n.date, kind: cur.kind })}")`;
}

function setStatus(kind) {
  if (!cur) return;
  const s = cur.els.status;
  if (app.C.ctl.mode === "sample") { s.textContent = "샘플 — 저장되지 않음"; return; }
  s.textContent = kind === "saving" ? "저장 중…" : kind === "saved" ? "✓ 저장됨" : "";
  s.className = "ne-status" + (kind === "saved" ? " ok" : "");
}

/** 관련 업무·후속 업무 목록을 다시 그린다(다른 화면 변경 후에도 호출). */
export function refreshNoteEditor() {
  if (!cur || !cur.panel) return;
  const { state } = app;
  const n = note();
  if (inserted() && state.data.notes[cur.id].deleted && !cur.remote) { teardown(); toast("다른 기기에서 삭제된 메모라 편집기를 닫았습니다"); return; }
  const tasks = state.data.tasks;
  const rel = cur.els.rel;
  rel.textContent = "";
  rel.append(el("span", { class: "lab", text: "관련 업무" }));
  const linked = (n.relatedTaskIds || []).map((id) => tasks.find((t) => t.id === id)).filter((t) => t && !t.deleted);
  const chips = el("div", { class: "ne-chips" });
  linked.forEach((t) => chips.append(taskChip(t)));
  chips.append(el("button", { class: "link addlink", text: "+ 업무 연결", attrs: { type: "button" }, on: { click: () => pickTasks() } }));
  rel.append(chips);

  const fol = cur.els.follow;
  fol.textContent = "";
  const follows = tasks.filter((t) => !t.deleted && t.sourceNoteId === cur.id);
  fol.hidden = !follows.length;
  if (follows.length) {
    fol.append(el("span", { class: "lab", text: "후속 업무" }));
    const list = el("div", { class: "ne-flist" });
    follows.forEach((t) => list.append(el("button", { class: "ne-fitem", attrs: { type: "button", title: "업무 위치로 이동" }, on: { click: () => gotoTask(t) } },
      app.struckText(t.title, t.id, t.status === "done"), app.statusBadge(t))));
    fol.append(list);
  }
}

function taskChip(t) {
  const struck = t.type === "recurring" ? t.status === "stopped" : isStruck(t);
  return el("button", { class: "ne-chip", attrs: { type: "button", title: "업무 위치로 이동" }, on: { click: () => gotoTask(t) } },
    el("span", { class: "ne-ck", text: app.TYPE_KO[t.type] }), app.struckText(t.title, t.id, struck));
}

function gotoTask(t) {
  const mobile = window.matchMedia("(max-width:1023px)").matches;
  if (mobile) closeNoteEditor().then(() => app.focusTask(t));
  else app.focusTask(t);
}

function pickTasks() {
  const n = persist();
  openLinkPicker({ kind: "task", title: "관련 업무 연결", sub: n.title || autoNoteTitle(n),
    isLinked: (id) => (n.relatedTaskIds || []).includes(id),
    toggle: (id) => { app.toggleLinkData(n, id); cur.lastWriteAt = n.updatedAt; },
    onClose: () => { app.changed(); } });
}

/** [후속 업무 추가]: 주간 업무 추가 창. 고른 본문 텍스트를 업무 내용에 미리 채운다. */
function openFollowUp(prefill) {
  const n = persist();
  app.changed();
  const back = el("div", { class: "dlg-back" });
  const close = () => { back.remove(); document.removeEventListener("keydown", onEsc, true); cur && cur.els.body.focus(); };
  const onEsc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const form = app.buildForm("adhoc", null, close, {
    prefill: { title: prefill },
    extra: { sourceNoteId: n.id },
    onDone: () => { close(); toast("후속 업무를 추가했습니다"); },
  });
  const box = el("div", { class: "dlg wide", attrs: { role: "dialog", "aria-modal": "true", "aria-label": "후속 업무 추가" } },
    el("h3", { text: "후속 업무 추가" }),
    el("p", { class: "dlg-sub", text: `출처: ${n.title || autoNoteTitle(n)} · ${app.shortWeek(app.state.weekId)} 주간 업무로 등록됩니다` }),
    form);
  back.append(box);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onEsc, true);
  document.body.append(back);
  (form.querySelector("input[name=department]") || form.querySelector("input"))?.focus();
}

async function deleteNote() {
  const n = note();
  const ok = await dialog({ title: "메모를 삭제할까요?", body: "후속 업무는 그대로 남고 출처 연결만 사라집니다.", dismissValue: false,
    actions: [{ label: "취소", value: false }, { label: "삭제", value: true, danger: true }] });
  if (!ok || !cur) return;
  if (inserted()) { n.deleted = true; n.updatedAt = new Date().toISOString(); }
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
    const mine = { title: c.els.title.value, body: c.els.body.value, kind: c.kind, date: c.els.date.value };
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
      if (isEmptyNote(n)) { n.deleted = true; n.updatedAt = new Date().toISOString(); }
      else if (!(n.title || "").trim()) { n.title = autoNoteTitle(n); n.updatedAt = new Date().toISOString(); }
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
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

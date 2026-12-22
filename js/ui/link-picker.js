// 업무↔메모 연결 창 (CLAUDE.md 4.5 "관련 업무 연결").
// 데스크톱은 가운데 창, 아이폰은 아래에서 올라오는 시트. 검색, 구분별 묶음, 완료·중단 업무는 접어 둔다.
// 체크하는 즉시 연결·해제되고(저장 위치는 note.relatedTaskIds 하나), 닫을 때 화면을 다시 그린다.
import { app } from "./app.js?v=82";
import { el, icon } from "./dom.js?v=82";
import { md, weekIdOf } from "../core/dates.js?v=82";
import { dueSortKey, dueText, timeMin } from "../core/due.js?v=82";
import { dayLabel } from "../core/notes.js?v=82";
import { isOn, noteKindTag, noteFallbackName } from "../core/modules.js?v=82";

const TASK_GROUPS = [["project", "프로젝트", "i-fold"], ["recurring", "반복 업무", "i-rep"], ["adhoc", "주간 업무", "i-list"]];
const TASK_ST = {
  project: { active: "진행중", hold: "보류", done: "완료" },
  recurring: { active: "", stopped: "중단" },
  adhoc: { todo: "미착수", doing: "진행중", waiting: "회신 대기", done: "완료" },
};
const isClosedTask = (t) => t.status === "done" || t.status === "stopped";
const norm = (s) => String(s || "").toLowerCase();

/**
 * @param {object} o
 * @param {"task"|"note"} o.kind  고를 대상
 * @param {string} o.title
 * @param {string} [o.sub]
 * @param {(id:string)=>boolean} o.isLinked
 * @param {(id:string)=>void} o.toggle
 * @param {()=>void} [o.onClose]
 */
export function openLinkPicker(o) {
  app.closeMenu();
  const { state } = app;
  // 순서는 열 때 한 번 정한다(체크할 때마다 줄이 움직이지 않게).
  const linkedAtOpen = new Set();
  let rows;
  if (o.kind === "task") {
    rows = state.data.tasks.filter((t) => !t.deleted).map((t) => ({ t, closed: isClosedTask(t) }));
    rows.forEach((r) => o.isLinked(r.t.id) && linkedAtOpen.add(r.t.id));
    const dueKey = (t) => (t.dueDate ? dueSortKey(t) : t.targetDate || "9999");
    rows.sort((a, b) => (linkedAtOpen.has(b.t.id) - linkedAtOpen.has(a.t.id)) || (dueKey(a.t) < dueKey(b.t) ? -1 : dueKey(a.t) > dueKey(b.t) ? 1 : 0)
      || ((b.t.createdAt || "") > (a.t.createdAt || "") ? 1 : -1));
  } else {
    rows = Object.values(state.data.notes).filter((n) => !n.deleted).map((n) => ({ n }));
    rows.sort((a, b) => (a.n.date < b.n.date ? 1 : a.n.date > b.n.date ? -1 : 0));
  }

  let q = "";
  let showClosed = false;
  const prevFocus = document.activeElement;
  const back = el("div", { class: "dlg-back lp-back" });
  const box = el("div", { class: "lp", attrs: { role: "dialog", "aria-modal": "true", "aria-label": o.title } });
  const count = el("span", { class: "lp-count" });
  const doneBtn = el("button", { class: "tb pri", text: "완료", attrs: { type: "button" }, on: { click: () => close() } });
  const search = el("input", { class: "lp-q", attrs: { type: "search", placeholder: o.kind === "task" ? "업무 이름·요청부서로 찾기" : "메모 제목·본문으로 찾기", "aria-label": "찾기", autocomplete: "off" } });
  const list = el("div", { class: "lp-list" });

  box.append(
    el("div", { class: "lp-hd" },
      el("div", { class: "lp-ttl" }, el("h3", { text: o.title }), o.sub ? el("p", { class: "lp-sub", text: o.sub }) : null),
      el("button", { class: "lp-x", attrs: { type: "button", "aria-label": "닫기" }, text: "✕", on: { click: () => close() } })),
    el("label", { class: "lp-search" }, icon("i-srch"), search),
    list,
    el("div", { class: "lp-ft" }, count, doneBtn));

  search.addEventListener("input", () => { q = norm(search.value.trim()); draw(); });

  function matches(r) {
    if (!q) return true;
    const hay = o.kind === "task" ? [r.t.title, r.t.department, r.t.waitingFor, r.t.memo] : [r.n.title, r.n.body];
    return q.split(/\s+/).every((w) => hay.some((h) => norm(h).includes(w)));
  }

  function taskRow(t) {
    const on = o.isLinked(t.id);
    const meta = [];
    if (t.type === "adhoc") { if (t.department) meta.push(t.department); if (t.dueDate) meta.push(`마감 ${dueText(t.dueDate, t.dueTime)}`); }
    if (t.type === "project" && t.targetDate) meta.push(`목표 ${md(t.targetDate)}`);
    if (t.type === "recurring") meta.push(app.cycleLabel(t));
    const st = (TASK_ST[t.type] || {})[t.status] || "";
    return rowBtn(t.id, on, [
      el("span", { class: "lp-name" }, app.struckText(t.title, t.id, t.type === "recurring" ? t.status === "stopped" : t.status === "done")),
      meta.length ? el("span", { class: "lp-meta", text: meta.join(" · ") }) : null,
    ], st);
  }
  function noteRow(n) {
    const on = o.isLinked(n.id);
    const first = (n.body || "").split("\n").map((l) => l.replace(/^\s*-\s+/, "").trim()).find(Boolean) || "";
    return rowBtn(n.id, on, [
      el("span", { class: "lp-name", text: n.title || `${dayLabel(n.date)} ${noteFallbackName(state.data, n.kind)}` }),
      el("span", { class: "lp-meta", text: [[dayLabel(n.date), noteKindTag(state.data, n.kind)].filter(Boolean).join(" · "), first].filter(Boolean).join(" · ") }),
    ], "");
  }
  function rowBtn(id, on, texts, side) {
    const b = el("button", { class: "lp-row" + (on ? " on" : ""), attrs: { type: "button", role: "checkbox", "aria-checked": String(on) },
      on: { click: () => { o.toggle(id); draw(); } } },
      el("span", { class: "tog lp-ck" + (on ? " done" : ""), attrs: { "aria-hidden": "true" } }),
      el("span", { class: "lp-txt" }, ...texts.filter(Boolean)),
      side ? el("span", { class: "lp-st", text: side }) : null);
    return b;
  }
  const groupHd = (label, n, ic) => el("div", { class: "lp-gh" }, ic ? icon(ic) : null, el("span", { text: label }), el("small", { text: String(n) }));

  function draw() {
    const scroll = list.scrollTop;
    list.textContent = "";
    const vis = rows.filter(matches);
    if (o.kind === "task") {
      const open = vis.filter((r) => !r.closed), closed = vis.filter((r) => r.closed);
      for (const [type, label, ic] of TASK_GROUPS.filter(([t]) => isOn(state.data, t))) { // 끈 구분은 고르지 않는다(1.18.0)
        const g = open.filter((r) => r.t.type === type);
        if (!g.length) continue;
        list.append(groupHd(label, g.length, ic), ...g.map((r) => taskRow(r.t)));
      }
      if (closed.length) {
        const expanded = showClosed || !!q || closed.some((r) => linkedAtOpen.has(r.t.id));
        list.append(el("button", { class: "lp-more", attrs: { type: "button", "aria-expanded": String(expanded) },
          text: `${expanded ? "▾" : "▸"} 완료·중단된 업무 ${closed.length}`, on: { click: () => { showClosed = !expanded; draw(); } } }));
        if (expanded) list.append(...closed.map((r) => taskRow(r.t)));
      }
      if (!vis.length) list.append(el("p", { class: "lp-empty", text: q ? "찾는 업무가 없습니다." : "연결할 업무가 없습니다. 먼저 업무를 등록하세요." }));
    } else {
      const wk = state.weekId || weekIdOf(state.today);
      const here = vis.filter((r) => r.n.weekId === wk), rest = vis.filter((r) => r.n.weekId !== wk);
      if (here.length) list.append(groupHd(app.shortWeek(wk), here.length), ...here.map((r) => noteRow(r.n)));
      if (rest.length) list.append(groupHd(here.length ? "이전 메모" : "메모", rest.length), ...rest.map((r) => noteRow(r.n)));
      if (!vis.length) list.append(el("p", { class: "lp-empty", text: q ? "찾는 메모가 없습니다." : "아직 쓴 메모가 없습니다. 위 입력줄에서 회의·연수 메모를 먼저 추가하세요." }));
    }
    const n = rows.filter((r) => o.isLinked(o.kind === "task" ? r.t.id : r.n.id)).length;
    count.textContent = n ? `${n}건 연결됨` : "연결된 항목 없음";
    list.scrollTop = scroll;
  }

  function close() {
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    if (o.onClose) o.onClose();
    app.render();
    if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
  }
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };

  draw();
  back.append(box);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onKey, true);
  document.body.append(back);
  // 터치 기기에서는 키보드가 바로 올라오지 않게 검색칸에 자동 포커스하지 않는다.
  if (window.matchMedia("(pointer:fine)").matches) search.focus(); else doneBtn.focus({ preventScroll: true });
}

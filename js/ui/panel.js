// 업무 상세 보기 틀. 내용은 main.js가 채운다.
//  · 넓은 화면(1024px 이상): 오른쪽에 붙는 패널. 왼쪽 주간 화면은 그대로 보이고 폭만 줄어든다.
//  · 아이폰·아이패드 세로: 아래에서 올라오는 시트. 처음엔 화면 아래쪽 일부만(빼꼼),
//    손잡이(또는 내용 맨 위)를 위로 끌면 전체 화면, 아래로 내리면 다시 작아지거나 닫힌다.
// 행을 눌러 그 자리에서 아래로 펼치는 동작은 쓰지 않는다(2026-12-10 사용자 요청).
import { el, icon } from "./dom.js?v=39";

const narrow = () => window.matchMedia("(max-width:1023px)").matches;
const PEEK = 0.58; // 빼꼼 상태에서 시트가 차지하는 화면 높이 비율

let cur = null; // { back, box, head, body, onClose, mode: "peek"|"full", h }

export function panelOpen() { return !!cur; }
export function panelBody() { return cur && cur.body; }

/** 패널을 연다(이미 열려 있으면 그 틀을 다시 쓴다). → { head, body } */
export function openPanel({ label, onClose }) {
  if (cur) { cur.onClose = onClose; cur.box.setAttribute("aria-label", label); return cur; }
  const head = el("div", { class: "dp-hd" });
  const body = el("div", { class: "dp-sc xp" });
  const grab = el("div", { class: "dp-grab", attrs: { "aria-hidden": "true" } }, el("span"));
  const x = el("button", { class: "dp-x", attrs: { type: "button", "aria-label": "닫기" }, on: { click: () => closePanel() } }, icon("i-x"));
  const box = el("div", { class: "dpan", attrs: { role: "dialog", "aria-label": label } }, grab, el("div", { class: "dp-top" }, head, x), body);
  const back = el("div", { class: "dp-back", on: { click: () => closePanel() } });
  cur = { back, box, head, body, onClose, mode: "peek" };
  document.body.append(back, box);
  document.body.classList.add("dp-open");
  document.addEventListener("keydown", onEsc);
  if (narrow()) {
    wireDrag(cur);
    setSheet("peek", false);
    // 아래에서 올라오는 첫 동작
    box.animate?.([{ transform: "translateY(100%)" }, { transform: "translateY(0)" }], { duration: reduce() ? 0 : 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
  requestAnimationFrame(() => back.classList.add("on"));
  window.addEventListener("resize", onResize);
  return cur;
}

export function closePanel() {
  if (!cur) return;
  const c = cur;
  cur = null;
  document.removeEventListener("keydown", onEsc);
  window.removeEventListener("resize", onResize);
  document.body.classList.remove("dp-open");
  c.back.remove();
  if (narrow() && c.box.animate && !reduce()) {
    const a = c.box.animate([{ transform: "translateY(0)" }, { transform: "translateY(100%)" }], { duration: 200, easing: "ease-in" });
    a.onfinish = a.oncancel = () => c.box.remove();
  } else c.box.remove();
  if (c.onClose) c.onClose();
}

/** 내용을 바꿔 끼운다. 스크롤 위치는 그대로 둔다. */
export function fillPanel(headNodes, bodyNodes) {
  if (!cur) return;
  const top = cur.body.scrollTop;
  cur.head.replaceChildren(...headNodes.filter(Boolean));
  cur.body.replaceChildren(...bodyNodes.filter(Boolean));
  cur.body.scrollTop = top;
}

/** 시트를 전체 화면으로(편집할 때 키보드에 가리지 않게). */
export function expandPanel() { if (cur && narrow()) setSheet("full", true); }

function reduce() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function onEsc(e) {
  if (e.key !== "Escape" || !cur) return;
  if (document.querySelector(".dlg-back,.modal-back,.lp-back,.palette-back,.ne-panel")) return; // 위에 뜬 창이 먼저 닫힌다
  if (e.target && e.target.closest && e.target.closest(".dpan form")) return; // 편집 칸의 Esc는 편집만 닫는다
  e.preventDefault();
  closePanel();
}
function onResize() {
  if (!cur) return;
  if (narrow()) { if (!cur.dragWired) wireDrag(cur); setSheet(cur.mode, false); }
  else { cur.box.style.height = ""; cur.box.classList.remove("full"); }
}

// ── 시트 높이(빼꼼 ↔ 전체) ──
function vh() { return window.innerHeight; } // 키보드가 올라와도 시트는 화면 기준 높이를 유지한다
function heightOf(mode) { return mode === "full" ? vh() : Math.round(vh() * PEEK); }
function setSheet(mode, animate) {
  if (!cur) return;
  cur.mode = mode;
  const b = cur.box;
  b.classList.toggle("full", mode === "full");
  b.style.transition = animate && !reduce() ? "height .24s cubic-bezier(.2,.8,.2,1)" : "none";
  b.style.height = heightOf(mode) + "px";
}

function wireDrag(c) {
  c.dragWired = true;
  const b = c.box;
  let startY = 0, startH = 0, dragging = false, lastY = 0, lastT = 0, v = 0, fromContent = false;
  const begin = (y, content) => { startY = lastY = y; lastT = performance.now(); startH = b.getBoundingClientRect().height; dragging = false; fromContent = content; v = 0; };
  const move = (y, ev) => {
    const dy = y - startY;
    if (!dragging) {
      if (Math.abs(dy) < 6) return;
      if (fromContent) {
        // 내용에서 시작한 끌기: 빼꼼 상태에서 위로, 또는 맨 위에서 아래로 당길 때만 시트를 움직인다
        const atTop = c.body.scrollTop <= 0;
        if (!((c.mode === "peek" && dy < 0) || (atTop && dy > 0))) { fromContent = false; startY = Infinity; return; }
      }
      dragging = true;
      b.style.transition = "none";
    }
    if (!dragging || startY === Infinity) return;
    if (ev && ev.cancelable) ev.preventDefault();
    const now = performance.now();
    v = (y - lastY) / Math.max(1, now - lastT); lastY = y; lastT = now;
    b.style.height = Math.max(80, Math.min(vh(), startH - dy)) + "px";
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    c.justDragged = true; setTimeout(() => { c.justDragged = false; }, 350);
    const h = b.getBoundingClientRect().height, H = vh();
    // 빠르게 튕기면 그 방향으로, 아니면 가까운 상태로
    if (v > 0.8) { if (c.mode === "full" && h > H * PEEK * 0.7) setSheet("peek", true); else closePanel(); return; }
    if (v < -0.8) { setSheet("full", true); return; }
    if (h < H * PEEK * 0.6) closePanel();
    else if (h > H * (PEEK + 1) / 2) setSheet("full", true);
    else setSheet("peek", true);
  };
  const top = b.querySelector(".dp-grab"), hd = b.querySelector(".dp-top");
  [top, hd].forEach((n) => {
    n.addEventListener("touchstart", (e) => { if (e.target.closest("button,input,select,textarea,a")) { startY = Infinity; return; } begin(e.touches[0].clientY, false); }, { passive: true });
    n.addEventListener("touchmove", (e) => { if (startY !== Infinity) move(e.touches[0].clientY, e); }, { passive: false });
    n.addEventListener("touchend", end);
  });
  c.body.addEventListener("touchstart", (e) => {
    if (e.target.closest("textarea,input,select,.editable.editing")) { startY = Infinity; return; }
    begin(e.touches[0].clientY, true);
  }, { passive: true });
  c.body.addEventListener("touchmove", (e) => { if (startY !== Infinity) move(e.touches[0].clientY, e); }, { passive: false });
  c.body.addEventListener("touchend", end);
  // 마우스(아이패드 트랙패드 등)로도 손잡이를 끌 수 있게
  top.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    begin(e.clientY, false);
    const mv = (ev) => move(ev.clientY, null);
    const up = () => { end(); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", up);
  });
  // 손잡이를 누르기만 하면 빼꼼 ↔ 전체
  top.addEventListener("click", () => !c.justDragged && setSheet(c.mode === "full" ? "peek" : "full", true));
}

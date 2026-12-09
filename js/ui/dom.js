// 화면 공통 도구. 사용자 입력은 항상 textContent로 넣는다(innerHTML 금지).

export function el(tag, opts, ...kids) {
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

export function icon(id, cls) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "i" + (cls ? " " + cls : ""));
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

/** 여러 줄 문자열 → 문단 노드들 */
function paragraphs(body) {
  if (body == null) return [];
  if (typeof body !== "string") return [body].flat();
  return body.split("\n").map((line) => el("p", { text: line }));
}

let dlgSeq = 0;
/**
 * 확인 대화상자. actions: [{ label, value, primary, danger, attrs, onClick }]
 * onClick은 클릭 처리 중 동기적으로 실행된다(Google 로그인 팝업처럼 사용자 조작이 필요한 일).
 * Esc·바깥 클릭은 dismissValue로 닫힌다. → Promise<value>
 */
export function dialog({ title, body, actions = [{ label: "확인", value: true, primary: true }], dismissValue = null, wide = false }) {
  return new Promise((resolve) => {
    const id = "dlg" + ++dlgSeq;
    const prevFocus = document.activeElement;
    const back = el("div", { class: "dlg-back" });
    const close = (v) => {
      back.remove();
      document.removeEventListener("keydown", onKey, true);
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus();
      resolve(v);
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(dismissValue); } };
    const btns = actions.map((a) => el("button", {
      class: "tb" + (a.primary ? " pri" : "") + (a.danger ? " danger" : ""),
      text: a.label, attrs: { type: "button", ...(a.attrs || {}) },
      on: { click: (ev) => { if (a.onClick) a.onClick(ev); close(a.value); } },
    }));
    const box = el("div", { class: "dlg" + (wide ? " wide" : ""), attrs: { role: "dialog", "aria-modal": "true", "aria-labelledby": id } },
      el("h3", { text: title, attrs: { id } }),
      el("div", { class: "dlg-body" }, ...paragraphs(body)),
      el("div", { class: "dlg-act" }, ...btns));
    back.append(box);
    back.addEventListener("mousedown", (e) => { if (e.target === back) close(dismissValue); });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
    (btns.find((b) => b.classList.contains("pri")) || btns[0])?.focus();
  });
}

/** 확인/취소 대화상자 → Promise<boolean> */
export function confirmDialog(title, body, okLabel = "확인", { danger = false } = {}) {
  return dialog({ title, body, dismissValue: false, actions: [
    { label: "취소", value: false },
    { label: okLabel, value: true, primary: !danger, danger },
  ] });
}

let toastTimer = null;
/**
 * 화면 아래 짧은 알림. action: { label, onClick } 을 주면 되돌리기 같은 버튼이 붙고 더 오래(6초) 남는다.
 * 마우스를 올리거나 버튼에 포커스가 있으면 사라지지 않는다.
 */
export function toast(text, { tone = "", action = null } = {}) {
  let t = document.querySelector(".toast");
  if (!t) {
    t = el("div", { class: "toast", attrs: { role: "status", "aria-live": "polite" } });
    t.addEventListener("mouseenter", () => clearTimeout(toastTimer));
    t.addEventListener("mouseleave", () => { if (t.classList.contains("show")) arm(t, 2000); });
    document.body.append(t);
  }
  t.textContent = "";
  t.append(el("span", { class: "tt", text }));
  if (action) {
    t.append(el("button", { class: "tact", text: action.label, attrs: { type: "button" },
      on: { click: () => { hideToast(); action.onClick(); } } }));
  }
  t.className = "toast show" + (action ? " act" : "") + (tone ? " " + tone : "");
  arm(t, action ? 6000 : 2600);
}
function arm(t, ms) {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (t.contains(document.activeElement)) { arm(t, 1500); return; }
    t.classList.remove("show", "act");
  }, ms);
}
export function hideToast() {
  clearTimeout(toastTimer);
  const t = document.querySelector(".toast");
  if (t) t.classList.remove("show", "act");
}

/** 텍스트 파일 내려받기 */
export function downloadText(filename, text, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  const a = el("a", { attrs: { href: url, download: filename } });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** 파일 고르기 → Promise<File|null> */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = el("input", { attrs: { type: "file", accept }, style: "display:none" });
    input.addEventListener("change", () => { resolve(input.files[0] || null); input.remove(); });
    input.addEventListener("cancel", () => { resolve(null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

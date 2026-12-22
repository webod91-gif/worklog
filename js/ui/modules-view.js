// 설정 > 쓰는 기능 (앱 1.18.0, 기획안 docs/CUSTOMIZATION-CONCEPT.md)
//  · 프로젝트·반복 업무·메모·보고서를 켜고 끈다. 주간 업무는 늘 켜져 있다
//  · 끄면 숨길 뿐 기록은 그대로 둔다(다시 켜면 그 자리에 돌아온다). 모든 기기에 같이 적용된다(settings.modules)
//  · 메모 종류는 이름만 바꾸고 숨긴다(저장 값 meeting·training·etc는 그대로, settings.noteKinds)
import { app } from "./app.js?v=78";
import { el } from "./dom.js?v=78";
import * as A from "../core/actions.js?v=78";
import { MODULE_LABEL, NOTE_KIND_IDS, NOTE_KIND_MAX, isOn, recordCount, noteKindLabel, noteSectionName } from "../core/modules.js?v=78";

// 받침에 맞는 조사(을/를)
const josa = (w, a, b) => { const c = w.charCodeAt(w.length - 1) - 0xAC00; return c >= 0 && c <= 11171 ? (c % 28 ? a : b) : `${a}(${b})`; };

async function setOn(m, on) {
  const { state } = app;
  const name = m === "note" ? noteSectionName(state.data) : MODULE_LABEL[m];
  if (!on) {
    const n = recordCount(state.data, m);
    if (n > 0) {
      const ok = await app.dialog({
        title: `${name}${josa(name, "을", "를")} 끌까요?`,
        body: `기록 ${n}건은 지우지 않고 숨겨 둡니다. 다시 켜면 그대로 보입니다.`,
        actions: [{ label: "취소", value: false }, { label: "끄기", value: true, primary: true }],
      });
      if (!ok) { app.render(); return; } // 버튼 묶음을 원래대로
    }
  }
  A.setModule(state.data.settings, m, on);
  app.changed(); app.render();
  app.toast(`${name}${josa(name, "을", "를")} ${on ? "켰습니다" : "껐습니다"}`);
}

function onOff(m) {
  const on = isOn(app.state.data, m);
  return el("div", { class: "segs fsegs", attrs: { role: "radiogroup", "aria-label": MODULE_LABEL[m] } },
    ...[[true, "켬"], [false, "끔"]].map(([v, l]) => {
      const r = el("input", { attrs: { type: "radio", name: "mod-" + m, value: String(v) } });
      r.checked = v === on;
      r.addEventListener("change", () => setOn(m, v));
      return el("label", { class: "seg" + (v === on ? " on" : "") }, r, el("span", { text: l }));
    }));
}

/** 메모 종류: 이름 칸 + 숨기기. 적어도 하나는 보이게 한다 */
function noteKindRows() {
  const { state } = app;
  const cur = () => {
    const nk = state.data.settings.noteKinds || {};
    return Object.fromEntries(NOTE_KIND_IDS.map((k) => [k, { label: noteKindLabel(state.data, k), hidden: !!(nk[k] && nk[k].hidden) }]));
  };
  const save = (k, patch, msg) => {
    const next = cur();
    next[k] = { ...next[k], ...patch };
    A.setNoteKinds(state.data.settings, next);
    app.changed(); app.render(); if (msg) app.toast(msg);
  };
  const now = cur();
  const shownCount = NOTE_KIND_IDS.filter((k) => !now[k].hidden).length;
  return el("div", { class: "nk-list" }, ...NOTE_KIND_IDS.map((k) => {
    const inp = el("input", { class: "setinput nk-name", attrs: { type: "text", value: now[k].label, maxlength: String(NOTE_KIND_MAX), "aria-label": "메모 종류 이름", autocomplete: "off" } });
    inp.addEventListener("change", () => save(k, { label: inp.value }, "메모 종류 이름을 바꿨습니다"));
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); inp.blur(); } });
    const cb = el("input", { attrs: { type: "checkbox" } });
    cb.checked = !now[k].hidden;
    const last = !now[k].hidden && shownCount === 1; // 마지막 하나는 숨길 수 없다
    if (last) cb.disabled = true;
    cb.addEventListener("change", () => save(k, { hidden: !cb.checked }));
    return el("div", { class: "nk-row" }, inp, el("label", { class: "chk", attrs: last ? { title: "종류는 적어도 하나 있어야 합니다" } : {} }, cb, "씀"));
  }));
}

export function modulesSettingsCard({ setCard, setRow, desc }) {
  const { state } = app;
  const card = setCard("쓰는 기능",
    setRow("주간 업무", el("span", { class: "setfix", text: "항상 켜짐" })),
    setRow("프로젝트", onOff("project")),
    setRow("반복 업무", onOff("recurring")),
    setRow("메모", onOff("note")),
    isOn(state.data, "note") ? setRow("메모 종류", noteKindRows()) : null,
    isOn(state.data, "note") ? desc("종류 이름을 바꾸거나 하나만 쓰면 '메모'로 부릅니다. 하나만 쓰면 종류를 고르지 않는 자유 메모가 됩니다.") : null,
    setRow("보고서", onOff("report")),
    desc("끈 기능은 화면·메뉴·검색·보고서·주간 마감 점검에서 숨깁니다. 기록은 지우지 않으므로 다시 켜면 그대로 보입니다. 연결된 다른 기기에도 같이 적용됩니다."));
  card.id = "mod-set";
  return card;
}

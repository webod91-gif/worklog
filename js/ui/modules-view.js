// 설정 > 쓰는 기능 (앱 1.18.0, 기획안 docs/CUSTOMIZATION-CONCEPT.md)
//  · 프로젝트·반복 업무·메모·보고서를 켜고 끈다. 주간 업무는 늘 켜져 있다
//  · 끄면 숨길 뿐 기록은 그대로 둔다(다시 켜면 그 자리에 돌아온다). 모든 기기에 같이 적용된다(settings.modules)
//  · 메모 종류는 이름을 바꾸고 끄고, 1.21.0부터 더하고 지운다(기본 세 종류의 저장 값은 그대로, settings.noteKinds)
import { app } from "./app.js?v=86";
import { el } from "./dom.js?v=86";
import * as A from "../core/actions.js?v=86";
import { MODULE_LABEL, NOTE_KIND_MAX, NOTE_KIND_LIMIT, isOn, recordCount, noteKindLabel, noteSectionName, noteKindIds, isCustomKind, newNoteKindId, nextNoteKindOrder, noteKindUse } from "../core/modules.js?v=86";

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

/** 켜고 끄는 스위치(1.20.2): 누르면 바로 바뀐다. 스크린리더에는 role=switch로 켜짐·꺼짐을 알린다 */
export function toggle(on, label, onChange, { disabled = false, title } = {}) {
  const b = el("button", { class: "switch", attrs: { type: "button", role: "switch", "aria-checked": String(on), "aria-label": label, ...(title ? { title } : {}) } });
  b.disabled = disabled;
  b.addEventListener("click", () => onChange(!on));
  return b;
}

function onOff(m) {
  const on = isOn(app.state.data, m);
  const name = m === "note" ? "메모" : MODULE_LABEL[m];
  return toggle(on, `${name} 쓰기`, (v) => setOn(m, v));
}

/** 메모 종류: 이름 칸 + 스위치(+ 더한 종류는 [삭제]), 맨 아래 새 종류 칸. 적어도 하나는 켜 둔다 */
function noteKindRows() {
  const { state } = app;
  const cur = () => {
    const nk = state.data.settings.noteKinds || {};
    return Object.fromEntries(noteKindIds(state.data).map((k) => [k, { label: noteKindLabel(state.data, k), hidden: !!(nk[k] && nk[k].hidden), ...(nk[k] && Number.isFinite(nk[k].order) ? { order: nk[k].order } : {}) }]));
  };
  const commit = (next, msg) => {
    A.setNoteKinds(state.data.settings, next);
    app.changed(); app.render(); if (msg) app.toast(msg);
  };
  const save = (k, patch, msg) => { const next = cur(); next[k] = { ...next[k], ...patch }; commit(next, msg); };
  const now = cur();
  const ids = Object.keys(now);
  const shownCount = ids.filter((k) => !now[k].hidden).length;
  const remove = async (k) => {
    const n = noteKindUse(state.data, k);
    if (n > 0) {
      await app.dialog({ title: `'${now[k].label}' 종류를 삭제할 수 없습니다`,
        body: `이 종류로 쓴 메모가 ${n}건 있습니다. 새 메모에서 고르지 않게 하려면 스위치를 끄세요.`,
        actions: [{ label: "확인", value: true, primary: true }] });
      return;
    }
    const next = cur(); delete next[k];
    if (Object.values(next).every((v) => v.hidden)) next.meeting = { ...next.meeting, hidden: false };
    commit(next, `'${now[k].label}' 종류를 삭제했습니다`);
  };
  const rows = ids.map((k) => {
    const inp = el("input", { class: "setinput nk-name", attrs: { type: "text", value: now[k].label, maxlength: String(NOTE_KIND_MAX), "aria-label": "메모 종류 이름", autocomplete: "off" } });
    inp.addEventListener("change", () => {
      if (isCustomKind(k) && !inp.value.trim()) { inp.value = now[k].label; return; } // 더한 종류는 이름을 비울 수 없다(지우려면 [삭제])
      save(k, { label: inp.value }, "메모 종류 이름을 바꿨습니다");
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); inp.blur(); } });
    const last = !now[k].hidden && shownCount === 1; // 마지막 하나는 끌 수 없다
    const sw = toggle(!now[k].hidden, `${now[k].label} 종류 쓰기`, (v) => save(k, { hidden: !v }),
      last ? { disabled: true, title: "종류는 적어도 하나 있어야 합니다" } : {});
    const del = isCustomKind(k)
      ? el("button", { class: "tb sm danger nk-del", text: "삭제", attrs: { type: "button", "aria-label": `${now[k].label} 종류 삭제` }, on: { click: () => remove(k) } })
      : el("span", { class: "nk-del", attrs: { "aria-hidden": "true" } }); // 줄 맞춤용 빈자리
    return el("div", { class: "nk-row" }, inp, sw, del);
  });
  // 새 종류: 이름을 쓰고 Enter 또는 [추가]. 모두 8개까지
  let add = null;
  if (ids.length < NOTE_KIND_LIMIT) {
    const ni = el("input", { class: "setinput nk-name nk-new", attrs: { type: "text", maxlength: String(NOTE_KIND_MAX), placeholder: "새 종류 이름", "aria-label": "새 메모 종류 이름", enterkeyhint: "done", autocomplete: "off" } });
    const doAdd = () => {
      const v = ni.value.trim().replace(/\s+/g, " ");
      if (!v) { ni.focus(); return; }
      if (ids.some((k) => now[k].label === v)) { app.toast(`'${v}' 종류가 이미 있습니다`); ni.select(); return; }
      const next = cur(); next[newNoteKindId(ids)] = { label: v, hidden: false, order: nextNoteKindOrder(next) };
      commit(next, `'${v}' 종류를 추가했습니다`);
      document.querySelector(".nk-new")?.focus({ preventScroll: true });
    };
    ni.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); doAdd(); } });
    add = el("div", { class: "nk-row nk-add" }, ni, el("button", { class: "tb sm pri", text: "추가", attrs: { type: "button" }, on: { click: doAdd } }));
  }
  return el("div", { class: "nk-list" }, ...rows, add);
}

const swRow = (row) => { row.classList.add("sw"); return row; };

export function modulesSettingsCard({ setCard, setRow, desc }) {
  const { state } = app;
  const card = setCard("쓰는 기능",
    swRow(setRow("프로젝트", onOff("project"))),
    swRow(setRow("반복 업무", onOff("recurring"))),
    swRow(setRow("메모", onOff("note"))),
    isOn(state.data, "note") ? setRow("메모 종류", noteKindRows()) : null,
    isOn(state.data, "note") ? desc(`종류는 ${NOTE_KIND_LIMIT}개까지 더할 수 있고, 더한 종류는 그 종류로 쓴 메모가 없을 때 삭제할 수 있습니다. 이름을 바꾸거나 종류를 더하면 '메모'로 부르고, 하나만 쓰면 종류를 고르지 않는 자유 메모가 됩니다.`) : null,
    swRow(setRow("보고서", onOff("report"))),
    desc("끈 기능은 화면·메뉴·검색·보고서·주간 마감 점검에서 숨깁니다. 기록은 지우지 않으므로 다시 켜면 그대로 보입니다. 연결된 다른 기기에도 같이 적용됩니다."));
  card.id = "mod-set";
  return card;
}

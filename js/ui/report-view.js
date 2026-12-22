// 보고서 화면 (CLAUDE.md 10장). 사이드바 [보고서] 메뉴.
// 주차를 고르고, 복사 범위(전체·금주 실적·차주 계획)와 회의·연수 포함 여부를 정하면
// 아래에 보고용 텍스트를 미리 보여 주고 [복사]로 클립보드에 넣는다.
import { app } from "./app.js?v=80";
import { el, icon } from "./dom.js?v=80";
import { buildReport, REPORT_SCOPES } from "../core/report.js?v=80";
import { weekLabel } from "../core/dates.js?v=80";
import * as A from "../core/actions.js?v=80";
import { pageHead } from "./lists.js?v=80";
import { isOn, noteShortName } from "../core/modules.js?v=80";

const opt = { weekId: null, scope: "all", notes: false };

export function renderReportView() {
  const { state } = app;
  const weeks = state.data.weeks;
  if (!opt.weekId || !weeks.includes(opt.weekId)) opt.weekId = state.weekId && weeks.includes(state.weekId) ? state.weekId : weeks[weeks.length - 1];
  const emoji = !!state.data.settings.reportEmoji;
  const text = buildReport(state.data, opt.weekId, { scope: opt.scope, includeNotes: opt.notes, emoji });

  // 주차: ‹ [선택] ›
  const idx = weeks.indexOf(opt.weekId);
  const step = (d) => { const n = weeks[idx + d]; if (n) { opt.weekId = n; app.render(); } };
  const sel = el("select", { class: "rp-week", attrs: { "aria-label": "보고할 주차" } });
  weeks.slice().reverse().forEach((w) => {
    const o = el("option", { attrs: { value: w }, text: weekLabel(w) });
    if (w === opt.weekId) o.selected = true;
    sel.append(o);
  });
  sel.addEventListener("change", () => { opt.weekId = sel.value; app.render(); });
  const prev = el("button", { class: "ch", text: "‹", attrs: { type: "button", "aria-label": "이전 주" }, on: { click: () => step(-1) } });
  const next = el("button", { class: "ch", text: "›", attrs: { type: "button", "aria-label": "다음 주" }, on: { click: () => step(1) } });
  prev.disabled = idx <= 0; next.disabled = idx >= weeks.length - 1;

  const scopes = el("div", { class: "segs rp-scope", attrs: { role: "radiogroup", "aria-label": "복사 범위" } });
  Object.entries(REPORT_SCOPES).forEach(([v, l]) => scopes.append(el("button", {
    class: "seg" + (v === opt.scope ? " on" : ""), text: l, attrs: { type: "button", role: "radio", "aria-checked": String(v === opt.scope) },
    on: { click: () => { opt.scope = v; app.render(); } } })));

  const nb = el("input", { attrs: { type: "checkbox" } });
  nb.checked = opt.notes;
  nb.addEventListener("change", () => { opt.notes = nb.checked; app.render(); });
  const eb = el("input", { attrs: { type: "checkbox" } });
  eb.checked = emoji;
  eb.addEventListener("change", () => {
    A.setSetting(state.data.settings, "reportEmoji", eb.checked);
    app.render();
  });

  const copy = el("button", { class: "tb pri rp-copy", attrs: { type: "button" }, on: { click: () => app.copyText(text) } }, icon("i-copy"), el("span", { text: "복사" }));
  const pre = el("pre", { class: "rp-pre", attrs: { "aria-label": "보고용 텍스트 미리보기", tabindex: "0" }, text });

  return el("div", { class: "report-page" },
    pageHead("보고서", "주차 업무일지를 보고용 텍스트로 복사합니다"),
    el("section", { class: "card rp-card" },
      el("div", { class: "rp-row" }, el("span", { class: "rp-lab", text: "주차" }), el("div", { class: "rp-wk" }, prev, sel, next)),
      el("div", { class: "rp-row" }, el("span", { class: "rp-lab", text: "범위" }), scopes),
      el("div", { class: "rp-row" }, el("span", { class: "rp-lab", text: "포함" }),
        el("div", { class: "rp-opts" },
          isOn(state.data, "note") ? el("label", { class: "chk" }, nb, `${noteShortName(state.data)} (날짜와 제목만)`) : null,
          isOn(state.data, "project") ? el("label", { class: "chk" }, eb, "신호등을 이모지로 🟢🟡🔴") : null)),
      el("div", { class: "rp-prehd" }, el("span", { class: "rp-lab", text: "미리보기" }), copy),
      pre));
}

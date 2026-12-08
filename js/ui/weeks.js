// 주차 이동·생성 (CLAUDE.md 5.2, 7.1)
// [이번 주 ▾]: 생성된 주차 목록. 맨 위 "이번 주로 이동", 맨 아래 "+ 새 주차 만들기"(점검으로 연결)
// [달력]: 생성된 주차를 달력에 표시. 날짜를 누르면 그 주차로 이동, 없는 주차면 만들지 묻는다.
import { app } from "./app.js?v=23";
import { el, dialog, toast } from "./dom.js?v=23";
import { weekIdOf, weekLabel, addDays, fmt, toDate } from "../core/dates.js?v=23";
import { canDeleteWeek, removeWeek } from "../core/weeks.js?v=23";

export function openWeekMenu(anchor) {
  const { state } = app;
  const tw = weekIdOf(state.today);
  const item = (label, fn, cls = "", sub = "") => el("button", { class: "mi2 wk " + cls, attrs: { type: "button" }, on: { click: () => { app.closeMenu(); fn(); } } },
    el("span", { text: label }), sub ? el("small", { text: sub }) : null);
  const list = el("div", { class: "wklist" });
  state.data.weeks.slice().reverse().forEach((w) => {
    const [, range] = /\((.+)\)/.exec(weekLabel(w)) || [];
    list.append(item(app.shortWeek(w) + (w === tw ? " · 이번 주" : ""), () => goWeek(w), w === state.weekId ? "on" : "", range || ""));
  });
  const next = app.nextWeekToCreate();
  const menu = el("div", { class: "rowmenu weekmenu", attrs: { role: "menu" } },
    item("이번 주로 이동", () => app.gotoThisWeek(), "strong"),
    el("div", { class: "msep" }),
    list,
    el("div", { class: "msep" }),
    item(`+ 새 주차 만들기 (${app.shortWeek(next)})`, () => app.startNewWeek(next), "add"),
    item("달력에서 다른 주차 만들기…", () => openCalendar(anchor), "sub"),
    el("div", { class: "msep" }),
    item(`${app.shortWeek(state.weekId)} 삭제…`, () => deleteWeek(state.weekId), "sub del"));
  app.menuAt(anchor, menu, 260);
  list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
}

/** 주차 삭제: 기록이 없는 주차만. 실수로 만든 주차를 정리하는 용도다. */
export async function deleteWeek(w) {
  const { state } = app;
  const tw = weekIdOf(state.today);
  const chk = canDeleteWeek(state.data, w, tw);
  if (!chk.ok) {
    await dialog({ title: `${app.shortWeek(w)}를 지울 수 없습니다`, body: chk.reason });
    return;
  }
  const ok = await dialog({ title: `${app.fullWeek(w)}를 삭제할까요?`, body: "이 주차에는 기록이 없습니다. 삭제해도 업무는 그대로이며, 필요하면 다시 만들 수 있습니다.", dismissValue: false,
    actions: [{ label: "취소", value: false }, { label: "주차 삭제", value: true, danger: true }] });
  if (!ok) return;
  removeWeek(state.data, w, new Date().toISOString());
  const ws = state.data.weeks;
  state.weekId = ws.includes(tw) && w > tw ? tw : ws.filter((x) => x < w).pop() || ws[0];
  app.setView("week");
  toast(`${app.shortWeek(w)}를 삭제했습니다`);
}

function goWeek(w) {
  const { state } = app;
  state.weekId = w;
  app.setView("week");
}

export function openCalendar(anchor) {
  const { state } = app;
  const start = toDate(state.weekId || state.today);
  let y = start.getFullYear(), m = start.getMonth();
  const box = el("div", { class: "rowmenu cal", attrs: { role: "dialog", "aria-label": "주차 달력" } });

  function draw() {
    box.textContent = "";
    const title = el("b", { text: `${y}년 ${m + 1}월` });
    const nav = (d, label) => el("button", { class: "ch", text: d < 0 ? "‹" : "›", attrs: { type: "button", "aria-label": label },
      on: { click: (e) => { e.stopPropagation(); m += d; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } draw(); } } });
    box.append(el("div", { class: "cal-hd" }, nav(-1, "이전 달"), title, nav(1, "다음 달")));
    const grid = el("div", { class: "cal-grid" });
    grid.append(el("div", { class: "cal-dows", attrs: { "aria-hidden": "true" } }, ...["월", "화", "수", "목", "금", "토", "일"].map((d) => el("span", { text: d }))));
    const first = fmt(new Date(y, m, 1));
    let w = weekIdOf(first);
    const last = fmt(new Date(y, m + 1, 0));
    while (w <= last) {
      const created = state.data.weeks.includes(w);
      const cls = "cal-wk" + (created ? " made" : "") + (w === state.weekId ? " cur" : "");
      const row = el("div", { class: cls, attrs: { title: created ? `${app.shortWeek(w)} 보기` : `${app.shortWeek(w)} — 아직 없음` } });
      for (let i = 0; i < 7; i++) {
        const d = addDays(w, i);
        const inMonth = d.slice(0, 7) === first.slice(0, 7);
        const wk = w;
        row.append(el("button", { class: "cal-d" + (inMonth ? "" : " out") + (d === state.today ? " today" : "") + (i >= 5 ? " we" : ""),
          text: String(toDate(d).getDate()), attrs: { type: "button", "aria-label": `${d}${created ? "" : " (주차 없음)"}` },
          on: { click: () => pick(wk) } }));
      }
      grid.append(row);
      w = addDays(w, 7);
    }
    box.append(grid, el("div", { class: "cal-legend" }, el("i", { class: "lg made" }), "만든 주차", el("i", { class: "lg cur" }), "보고 있는 주차"));
  }
  async function pick(w) {
    app.closeMenu();
    if (state.data.weeks.includes(w)) { goWeek(w); return; }
    const ok = await dialog({ title: `${app.fullWeek(w)}가 아직 없습니다`, body: "이 주차를 만들까요? 만들기 전에 직전 주차에서 빠진 업무를 먼저 확인합니다.", dismissValue: false,
      actions: [{ label: "취소", value: false }, { label: "주차 만들기", value: true, primary: true }] });
    if (ok) app.startNewWeek(w);
  }
  draw();
  app.menuAt(anchor, box, 300);
}

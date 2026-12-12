// 주차 이동·생성 (CLAUDE.md 5.2, 7.1)
// 주차 이동은 두 가지로만: 날짜 줄 ‹ ›(한 주씩), 주차 제목을 누르면 여는 달력(멀리).
// 달력: 만든 주차를 칠해 보여 주고, 누르면 그 주차로. 없는 주차면 만들지 묻는다. 아래에 [이번 주로][+ 새 주차].
// 주차 삭제: 설정 > 주차 정리, 그리고 달력 아래 [N주차 삭제](보고 있는 주차에 기록이 없을 때만).
import { app } from "./app.js?v=60";
import { el, dialog, toast } from "./dom.js?v=60";
import { weekIdOf, addDays, fmt, toDate } from "../core/dates.js?v=60";
import { canDeleteWeek, removeWeek } from "../core/weeks.js?v=60";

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
  if (state.view === "settings") app.render(); else app.setView("week"); // 설정 > 주차 정리에서는 그 화면에 머문다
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
    const tw = weekIdOf(state.today), next = app.nextWeekToCreate();
    const foot = el("div", { class: "dp-quick cal-foot" });
    if (state.weekId !== tw && state.data.weeks.includes(tw)) {
      foot.append(el("button", { class: "tb sm", text: "이번 주로", attrs: { type: "button" }, on: { click: () => { app.closeMenu(); app.gotoThisWeek(); } } }));
    }
    foot.append(el("button", { class: "tb sm", text: `+ ${app.shortWeek(next)} 만들기`, attrs: { type: "button" },
      on: { click: () => { app.closeMenu(); app.startNewWeek(next); } } }));
    // 보고 있는 주차에 기록이 없으면 여기서 바로 지울 수 있다(아이폰에서도 찾기 쉽게)
    if (state.weekId && canDeleteWeek(state.data, state.weekId, tw).ok) {
      foot.append(el("button", { class: "tb sm ghost danger cal-del", text: `${app.shortWeek(state.weekId)} 삭제`, attrs: { type: "button" },
        on: { click: () => { app.closeMenu(); deleteWeek(state.weekId); } } }));
    }
    box.append(foot);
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

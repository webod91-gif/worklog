// 프로젝트 이력 패널 (CLAUDE.md 4.1 [이력 보기], 4.5 이력 표시)
// 위: 주차별 신호등 추이 한 줄. 아래: 주차별 신호등·진척사항·차주 계획·코멘트·연결 메모 타임라인(최신순).
import { app } from "./app.js?v=48";
import { el } from "./dom.js?v=48";
import { projectHistory } from "../core/history.js?v=48";
import { thursdayInfo, md } from "../core/dates.js?v=48";
import { dueStatus } from "../core/rules.js?v=48";

const HL = { green: ["정상", "bo", "g"], yellow: ["주의", "bc", "a"], red: ["지연", "bs", "r"] };

function dueStatusText(task, today) {
  const s = dueStatus(task.targetDate, today, { done: task.status === "done" });
  return s ? ` (${s.label})` : "";
}

export function openHistory(task) {
  app.closeMenu();
  const { state } = app;
  const h = projectHistory(state.data, task.id);
  const back = el("div", { class: "modal-back" });
  const close = () => { back.remove(); document.removeEventListener("keydown", onEsc, true); };
  const onEsc = (e) => { if (e.key === "Escape" && !document.querySelector(".dlg-back")) { e.stopPropagation(); close(); } };

  const st = { active: "진행중", hold: "보류", done: "완료" }[task.status] || "";
  const meta = [st, task.targetDate ? `목표 ${md(task.targetDate)}${dueStatusText(task, state.today)}` : "목표 없음",
    `등록 ${app.shortWeek(task.createdWeek)}`, task.doneWeek ? `완료 ${app.shortWeek(task.doneWeek)}` : ""].filter(Boolean).join(" · ");

  // 신호등 추이
  const trend = el("div", { class: "trend", attrs: { role: "list", "aria-label": "주차별 신호등 추이" } });
  let lastMonth = null;
  h.trend.forEach((x) => {
    const [label, , dot] = HL[x.health] || ["미입력", "", "none"];
    const { month, nth } = thursdayInfo(x.weekId);
    trend.append(el("div", { class: "tr-cell", attrs: { role: "listitem", "aria-label": `${app.shortWeek(x.weekId)} ${label}`, title: `${app.shortWeek(x.weekId)} · ${label}${x.carried ? " (직전 값)" : ""}` } },
      el("small", { class: "tr-m", text: month !== lastMonth ? `${month}월` : "" }),
      el("i", { class: `tr-dot ${dot}${x.carried ? " faint" : ""}` }),
      el("small", { text: `${nth}주` })));
    lastMonth = month;
  });

  // 타임라인
  const tl = el("div", { class: "timeline" });
  if (!h.timeline.length) tl.append(el("div", { class: "empty", text: "아직 기록한 주차가 없습니다." }));
  h.timeline.forEach((x) => {
    const e = x.entry || {};
    const hd = el("div", { class: "tl-hd" },
      el("b", { text: app.fullWeek(x.weekId) }),
      x.health ? el("span", { class: "badge " + HL[x.health][1] + (x.carried ? " faint" : ""), text: HL[x.health][0] }) : null,
      state.data.weeks.includes(x.weekId) ? el("button", { class: "link tl-go", text: "이 주차로 이동", attrs: { type: "button" },
        on: { click: () => { close(); app.focusTask(task, x.weekId); } } }) : null);
    const item = el("div", { class: "tl-item" }, hd);
    const block = (label, text) => { if (text && text.trim()) item.append(el("div", { class: "tl-block" }, el("span", { class: "lab", text: label }), app.readList(text, ""))); };
    block("진척사항", e.progress);
    block("차주 계획", e.nextPlan);
    block("코멘트", e.comment);
    if (x.notes.length) {
      const nb = el("div", { class: "tl-block" }, el("span", { class: "lab", text: "관련 메모" }));
      x.notes.forEach((n) => nb.append(el("button", { class: "link tl-note", text: app.noteLabel(n), attrs: { type: "button" },
        on: { click: () => { close(); app.openNoteEditor(n); } } })));
      item.append(nb);
    }
    tl.append(item);
  });

  const panel = el("div", { class: "modal hist", attrs: { role: "dialog", "aria-modal": "true", "aria-label": `${task.title} 이력` } },
    el("div", { class: "mhd" }, el("h3", { text: "프로젝트 이력" }),
      el("button", { class: "link close", text: "닫기", attrs: { type: "button" }, on: { click: close } })),
    el("div", { class: "hist-title" }, app.struckText(task.title, task.id, task.status === "done")),
    el("div", { class: "hist-meta", text: meta }),
    h.trend.length ? el("div", { class: "hist-sec" }, el("span", { class: "lab", text: "신호등 추이" }), trend) : null,
    el("div", { class: "hist-sec grow" }, el("span", { class: "lab", text: "주차별 기록" }), tl));
  back.append(panel);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onEsc, true);
  document.body.append(back);
  panel.querySelector(".close").focus();
}

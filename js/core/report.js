// 보고용 텍스트 만들기 (순수 함수). CLAUDE.md 10장.
import { weekLabel, md, weekDaysMonToFri, addDays, weekdayKey } from "./dates.js?v=94";
import {
  isVisible, entryKey, latestPriorEntry, weekOrdinal, deferralCount, sortByOrder,
} from "./rules.js?v=94";
import { dueSortKey, dueText } from "./due.js?v=94";
import { readLeaves, weekLeaveLines } from "./leave.js?v=94";
import { noteFallbackName, scoped } from "./modules.js?v=94";

const DAYS = ["mon", "tue", "wed", "thu", "fri"];
const DAY_KO = { mon: "월", tue: "화", wed: "수", thu: "목", fri: "금" };
const WD_KO = ["일", "월", "화", "수", "목", "금", "토"];
const HEALTH_TEXT = { green: "(정상)", yellow: "(주의)", red: "(지연)" };
const HEALTH_EMOJI = { green: "🟢", yellow: "🟡", red: "🔴" };
const CYCLE = { daily: "매일", weekly: "매주", biweekly: "격주", monthly: "매월" };
const ADHOC_STATUS = { todo: "미착수", doing: "진행중", waiting: "회신 대기", done: "완료" };

export const REPORT_SCOPES = {
  all: "전체",
  thisweek: "이번 주 실적만",
  next: "다음 주 계획만",
};

/**
 * 여러 줄 텍스트를 한 항목으로. 첫 줄은 prefix 뒤에, 둘째 줄부터는
 * 첫 줄의 들여쓰기(글머리 "- " 다음 위치)에 맞춘다. (7.7)
 */
export function indentLines(prefix, text) {
  const lines = String(text).replace(/\s+$/, "").split("\n");
  const m = /^(\s*(?:[-○]\s)?)/.exec(prefix);
  const pad = " ".repeat(m ? m[1].length : 0);
  return [prefix + lines[0], ...lines.slice(1).map((l) => pad + l)].join("\n");
}

function healthOf(data, task, weekId) {
  const e = data.entries[entryKey(task.id, weekId)];
  if (e && !e.deleted && e.health) return e.health;
  const prior = latestPriorEntry(data.entries, data.weeks, task.id, weekId, (x) => x.health);
  return prior ? prior.entry.health : null;
}

function entryOf(data, taskId, weekId) {
  const e = data.entries[entryKey(taskId, weekId)];
  return e && !e.deleted ? e : null;
}

/**
 * 보고용 텍스트.
 * opts.scope: "all" | "thisweek"(차주 계획 제외) | "next"(프로젝트 차주 계획 + 이월될 미완료 주간 업무)
 * opts.includeNotes: 메모 제목 목록 포함
 * opts.emoji: 신호등을 이모지로
 */
export function buildReport(data, weekId, { scope = "all", includeNotes = false, emoji = false } = {}) {
  data = scoped(data); // 끈 구분은 보고서에서 뺀다(1.18.0)
  const out = [`[${weekLabel(weekId)} 업무일지]`, ...weekLeaveLines(readLeaves(data.settings), weekId)]; // 그 주 휴가 한 줄(v4.14)
  const visible = (type) => sortByOrder((data.tasks || []).filter((t) => t.type === type && isVisible(t, weekId)));
  const H = emoji ? HEALTH_EMOJI : HEALTH_TEXT;

  // ■ 프로젝트
  const projLines = [];
  for (const t of visible("project")) {
    const e = entryOf(data, t.id, weekId) || {};
    const progress = (e.progress || "").trim();
    const nextPlan = (e.nextPlan || "").trim();
    if (scope === "next" && !nextPlan) continue;
    let head = ` ○ ${t.title}`;
    if (t.targetDate) head += ` (목표 ${md(t.targetDate)})`;
    if (t.status === "done") head += " (완료)";
    else if (t.status === "hold") head += " (보류)";
    else {
      const h = healthOf(data, t, weekId);
      if (h && H[h]) head += " " + H[h];
    }
    projLines.push(head);
    if (scope !== "next" && progress) projLines.push(indentLines("   - 금주: ", progress));
    if (scope !== "thisweek" && nextPlan) projLines.push(indentLines("   - 차주: ", nextPlan));
  }
  if (projLines.length) out.push("", "■ 프로젝트", ...projLines);

  // ■ 반복업무 (차주 계획만일 때는 제외)
  if (scope !== "next") {
    const days = weekDaysMonToFri(weekId);
    const recLines = [];
    for (const t of visible("recurring")) {
      const e = entryOf(data, t.id, weekId) || {};
      let result;
      if (t.cycle === "daily") {
        const n = DAYS.filter((k) => e.checks && e.checks[k]).length;
        result = `${n}/5일 수행`;
      } else if (e.doneDay) {
        const on = e.doneDate || days[DAYS.indexOf(e.doneDay)]; // 다음 주로 미뤄서 한 업무는 실제로 한 날짜(1.21.9)
        result = `완료 (${DAY_KO[weekdayKey(on)] || DAY_KO[e.doneDay]} ${md(on)})`;
      } else result = "미수행";
      recLines.push(` - ${t.title} [${CYCLE[t.cycle] || ""}] ${result}`);
    }
    if (recLines.length) out.push("", "■ 반복업무", ...recLines);
  }

  // ■ 주간 업무 (미완료 먼저, 마감 임박순, 마감 미정 마지막)
  let adhoc = visible("adhoc");
  if (scope === "next") adhoc = adhoc.filter((t) => t.status !== "done");
  adhoc.sort((a, b) => {
    const da = a.status === "done" ? 1 : 0, db = b.status === "done" ? 1 : 0;
    if (da !== db) return da - db;
    const av = dueSortKey(a), bv = dueSortKey(b);
    return av < bv ? -1 : av > bv ? 1 : 0;
  });
  const adLines = adhoc.map((t) => {
    const parts = [t.dueDate ? `마감 ${dueText(t.dueDate, t.dueTime)}` : "마감 미정"];
    if (t.status === "waiting" && (t.waitingFor || "").trim()) parts.push(`회신 대기: ${t.waitingFor.trim()}`);
    else parts.push(ADHOC_STATUS[t.status] || "");
    const n = weekOrdinal(t, weekId);
    if (n > 1 && t.status !== "done") parts.push(`${n}주째`);
    const k = deferralCount(t.dueHistory);
    if (k > 0) parts.push(`연기 ${k}회`);
    const dept = t.department ? `[${t.department}] ` : "";
    return ` - ${dept}${t.title} (${parts.filter(Boolean).join(", ")})`;
  });
  if (adLines.length) out.push("", "■ 주간 업무", ...adLines);

  // ■ 메모 (날짜와 제목만)
  if (includeNotes) {
    const sun = addDays(weekId, 6);
    const notes = Object.values(data.notes || {})
      .filter((n) => !n.deleted && n.weekId === weekId && n.date >= weekId && n.date <= sun)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const nLines = notes.map((n) => {
      const wd = WD_KO[new Date(n.date + "T00:00:00").getDay()];
      return ` - ${md(n.date)}(${wd}) ${(n.title || "").trim() || noteFallbackName(data, n.kind)}`;
    });
    if (nLines.length) out.push("", "■ 메모", ...nLines);
  }

  return out.join("\n");
}


// 휴가 일정 (순수 함수). CLAUDE.md 18.12 (v4.14)
// settings.leaves = [{ id, start, end, kind: "full" | "am" | "pm", memo }]. 반차는 start = end.
// 근무일 = 월~금 중 종일 휴가가 아닌 날. 반차는 근무일로 친다. 공휴일은 고려하지 않는다.
import { addDays, weekdayKey, md, toDate } from "./dates.js?v=71";

const KINDS = ["full", "am", "pm"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isWeekday = (d) => !["sat", "sun"].includes(weekdayKey(d));
const WD = ["일", "월", "화", "수", "목", "금", "토"];

/** "12/24(목)" */
export function mdw(date) { return `${md(date)}(${WD[toDate(date).getDay()]})`; }

/** settings.leaves를 읽는다: 잘못된 항목은 빼고, 시작일 순. 반차는 하루로 맞춘다. */
export function readLeaves(settings) {
  const raw = settings && Array.isArray(settings.leaves) ? settings.leaves : [];
  return raw
    .filter((l) => l && DATE_RE.test(l.start || "") && DATE_RE.test(l.end || l.start || ""))
    .map((l) => {
      const kind = KINDS.includes(l.kind) ? l.kind : "full";
      let start = l.start, end = l.end || l.start;
      if (end < start) [start, end] = [end, start];
      if (kind !== "full") end = start;
      const out = { id: l.id || `${start}_${kind}`, start, end, kind, memo: typeof l.memo === "string" ? l.memo : "" };
      // keep: 휴가 전 [그대로 두기]를 고른 업무 id(다시 묻지 않는다, 1.14.3)
      const keep = Array.isArray(l.keep) ? l.keep.filter((x) => typeof x === "string") : [];
      if (keep.length) out.keep = keep;
      return out;
    })
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** 그날의 휴가(종일이 반차보다 앞선다). 없으면 null. */
export function leaveOn(leaves, date) {
  const hit = leaves.filter((l) => l.start <= date && date <= l.end);
  return hit.find((l) => l.kind === "full") || hit[0] || null;
}
export const isFullLeave = (leaves, date) => leaves.some((l) => l.kind === "full" && l.start <= date && date <= l.end);
export const isWorkday = (leaves, date) => isWeekday(date) && !isFullLeave(leaves, date);

/** 다음·이전 근무일(주말·종일 휴가를 건너뜀) */
export function nextWork(leaves, date) {
  let d = addDays(date, 1);
  for (let i = 0; i < 400 && !isWorkday(leaves, d); i++) d = addDays(d, 1);
  return d;
}
export function prevWork(leaves, date) {
  let d = addDays(date, -1);
  for (let i = 0; i < 400 && !isWorkday(leaves, d); i++) d = addDays(d, -1);
  return d;
}

/**
 * 종일 휴가 묶음: 겹치거나 사이에 근무일이 없는 휴가는 하나로.
 * → [{ start, end, lastDay(휴가 전 마지막 근무일), returnDay(복귀일), memo }]
 */
export function leaveBlocks(leaves) {
  const full = leaves.filter((l) => l.kind === "full");
  const out = [];
  for (const l of full) {
    const last = out[out.length - 1];
    // 이어짐 판단: 앞 묶음 끝 다음 '평일'(주말만 건너뜀)이 이 휴가 시작 이전이면 같은 묶음
    if (last) {
      let nx = addDays(last.end, 1);
      while (!isWeekday(nx)) nx = addDays(nx, 1);
      if (l.start <= nx) { if (l.end > last.end) last.end = l.end; if (l.memo && !last.memo) last.memo = l.memo; last.keep.push(...(l.keep || [])); continue; }
    }
    out.push({ id: l.id, start: l.start, end: l.end, memo: l.memo, keep: [...(l.keep || [])] });
  }
  return out.map((b) => ({ ...b, lastDay: prevWork(leaves, b.start), returnDay: nextWork(leaves, b.end) }));
}

/** from부터 to까지(둘 다 포함) 근무일 수 */
function workdaysBetween(leaves, from, to) {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(leaves, d)) n++;
  return n;
}

export const PRE_DAYS = 3; // 휴가 시작 3근무일 전부터

/**
 * 오늘이 휴가의 어느 시점인지. (18.12) 휴가 중 > 복귀 첫날 > 휴가 전 순서로 본다.
 * → null 또는 { phase: "during" | "return" | "before", start, end, lastDay, returnDay, preStart, memo }
 *   before에는 workLeft(오늘부터 휴가 전 마지막 근무일까지 근무일 수, 오늘 포함)도 있다
 *   preStart: 휴가 전 시점이 시작되는 날(이날부터 마감을 옮긴 업무는 다시 묻지 않는다)
 */
export function leavePhase(leaves, today) {
  const blocks = leaveBlocks(leaves);
  const withPre = (b) => {
    let preStart = b.lastDay;
    for (let i = 1; i < PRE_DAYS; i++) preStart = prevWork(leaves, preStart);
    return { ...b, preStart };
  };
  const during = blocks.find((b) => b.start <= today && today < b.returnDay);
  if (during) return { phase: "during", ...withPre(during) };
  const back = blocks.find((b) => b.returnDay === today);
  if (back) return { phase: "return", ...withPre(back) };
  if (!isWorkday(leaves, today)) return null;
  const pre = blocks.find((b) => today <= b.lastDay && workdaysBetween(leaves, today, b.lastDay) <= PRE_DAYS);
  return pre ? { phase: "before", ...withPre(pre), workLeft: workdaysBetween(leaves, today, pre.lastDay) } : null;
}

/**
 * 근무 시간을 반차에 맞춘다: 오전 반차 → 시작 13:00, 오후 반차 → 끝 13:00. (분 단위 prefs)
 */
export function halfDayPrefs(prefs, leaveToday) {
  if (!prefs || !leaveToday || leaveToday.kind === "full") return prefs;
  if (leaveToday.kind === "am") return { ...prefs, start: Math.max(prefs.start, 780) };
  return { ...prefs, end: Math.min(prefs.end, 780) };
}

/** 그 주(월~금)에 걸친 휴가를 보고서 줄로: ["휴가: 12/21~12/23", "오후 반차: 12/18"] */
export function weekLeaveLines(leaves, weekId) {
  const mon = weekId, fri = addDays(weekId, 4);
  const span = (l) => { const s = l.start < mon ? mon : l.start, e = l.end > fri ? fri : l.end; return s === e ? md(s) : `${md(s)}~${md(e)}`; };
  const hit = leaves.filter((l) => l.start <= fri && l.end >= mon);
  const lines = [];
  const full = hit.filter((l) => l.kind === "full").map(span);
  if (full.length) lines.push(`휴가: ${full.join(", ")}`);
  for (const [k, label] of [["am", "오전 반차"], ["pm", "오후 반차"]]) {
    const h = hit.filter((l) => l.kind === k).map(span);
    if (h.length) lines.push(`${label}: ${h.join(", ")}`);
  }
  return lines;
}

/** 그 주 월~금 중 근무일인 요일 키 */
export function workdayKeys(leaves, weekId) {
  return ["mon", "tue", "wed", "thu", "fri"].filter((_, i) => isWorkday(leaves, addDays(weekId, i)));
}

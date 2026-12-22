// 구분별 목록·완료 화면·검색 화면용 순수 함수. CLAUDE.md 6장, 7.3장.
import { toDate, fmt, addDays } from "./dates.js?v=80";
import { scoped } from "./modules.js?v=80";

/** 완료·중단 날짜 */
export function closedDate(task) {
  return task.doneDate || task.stoppedDate || null;
}

/** 완료·중단 여부 */
export function isClosed(task) {
  return task.status === "done" || task.status === "stopped";
}

/**
 * 완료 화면 목록: 완료·중단된 업무를 완료일 최신순으로.
 * opts: { kinds: ["project","recurring","adhoc"], from, to }  (날짜는 YYYY-MM-DD, 비우면 제한 없음)
 */
export function closedTasks(data, { kinds, from = null, to = null } = {}) {
  data = scoped(data); // 끈 구분은 완료 화면에서 뺀다(1.18.0)
  const ks = kinds && kinds.length ? kinds : ["project", "recurring", "adhoc"];
  return (data.tasks || [])
    .filter((t) => !t.deleted && ks.includes(t.type) && isClosed(t))
    .filter((t) => {
      const d = closedDate(t);
      if (!from && !to) return true;
      return !!d && (!from || d >= from) && (!to || d <= to);
    })
    .sort((a, b) => {
      const da = closedDate(a) || "", db = closedDate(b) || "";
      if (da !== db) return da < db ? 1 : -1;
      return (a.updatedAt || "") < (b.updatedAt || "") ? 1 : -1;
    });
}

/**
 * 구분별 목록의 상태 필터.
 * filter: "open"(미완료: 완료·중단 제외) | "waiting" | "hold" | "closed" | "all"
 */
export function statusFilter(task, filter) {
  switch (filter) {
    case "open": return !isClosed(task);
    case "waiting": return task.status === "waiting";
    case "hold": return task.status === "hold";
    case "closed": return isClosed(task);
    default: return true;
  }
}

/** 빠른 기간 선택(6.1). kind: "month" | "3m" | "year" | "all" → { from, to } */
export function quickRange(kind, today) {
  const d = toDate(today);
  const y = d.getFullYear(), m = d.getMonth();
  switch (kind) {
    case "month": return { from: fmt(new Date(y, m, 1)), to: fmt(new Date(y, m + 1, 0)) };
    case "3m": return { from: addDays(fmt(new Date(y, m - 3, d.getDate())), 1), to: today };
    case "year": return { from: `${y}-01-01`, to: `${y}-12-31` };
    default: return { from: null, to: null };
  }
}

/**
 * 검색 결과 정렬(6.2). by: "created"(최근 등록순, 기본) | "done"(완료일 최신순) | "due"(마감일·목표일 빠른 순)
 * 값이 없는 항목은 뒤로 보낸다. 원래 순서(등록 최신순)를 동률 기준으로 유지한다.
 */
export function sortResults(results, by = "created") {
  if (by === "created") return results.slice();
  const key = (r) => {
    const t = r.item;
    if (by === "done") return r.kind === "note" ? null : closedDate(t);
    if (by === "due") return r.kind === "note" ? null : (t.dueDate || t.targetDate || null);
    return null;
  };
  return results
    .map((r, i) => ({ r, i, k: key(r) }))
    .sort((a, b) => {
      if (!a.k && !b.k) return a.i - b.i;
      if (!a.k) return 1;
      if (!b.k) return -1;
      if (a.k !== b.k) return by === "done" ? (a.k < b.k ? 1 : -1) : (a.k < b.k ? -1 : 1);
      return a.i - b.i;
    })
    .map((x) => x.r);
}

/**
 * 스니펫을 강조 구간으로 나눈다(6.2 형광펜). 대소문자 무시, 여러 단어.
 * → [{ text, hit }]  화면에서는 hit 구간만 <mark>로 감싸 textContent로 넣는다.
 */
export function highlightParts(text, keyword) {
  const words = (keyword || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!text) return [];
  if (!words.length) return [{ text, hit: false }];
  const low = text.toLowerCase();
  const marks = new Array(text.length).fill(false);
  for (const w of words) {
    let i = low.indexOf(w);
    while (i >= 0) { for (let k = i; k < i + w.length; k++) marks[k] = true; i = low.indexOf(w, i + w.length); }
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === marks[i]) last.text += text[i];
    else out.push({ text: text[i], hit: marks[i] });
  }
  return out;
}

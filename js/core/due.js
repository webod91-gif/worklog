// 주간 업무 마감 시간 (순수 함수). CLAUDE.md 3장·4.3·7.2 (v4.14)
// dueTime: "HH:MM" 또는 null. 마감일(dueDate)이 있을 때만 의미가 있다.
import { md } from "./dates.js?v=88";

const pad2 = (n) => String(n).padStart(2, "0");

// "15:00", "9:30", "15시", "15시 30분", "3시 반", "오후 3시", "오전 10:30"
const TIME_RE = /^\s*(오전|오후)?\s*(\d{1,2})(?::(\d{2})|\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?)/;

/**
 * 글 맨 앞에서 시각을 읽는다. → { time: "HH:MM", length: 읽은 글자 수 } 또는 null
 * 오전·오후 없이 쓴 1~6시는 오후로 본다(업무 마감 "3시"는 대개 15시).
 */
export function readTime(str) {
  const m = TIME_RE.exec(str || "");
  if (!m) return null;
  let h = +m[2];
  const min = m[3] != null ? +m[3] : m[4] != null ? +m[4] : m[5] ? 30 : 0;
  if (m[1] === "오후" && h < 12) h += 12;
  else if (m[1] === "오전" && h === 12) h = 0;
  else if (!m[1] && h >= 1 && h <= 6) h += 12;
  if (h > 23 || min > 59) return null;
  return { time: `${pad2(h)}:${pad2(min)}`, length: m[0].length };
}

/** 칸 값 → "HH:MM" 또는 null(비었거나 읽을 수 없음). 글 전체가 시각이어야 한다. */
export function normTime(v) {
  const s = (v || "").trim();
  if (!s) return null;
  const r = readTime(s);
  return r && r.length === s.length ? r.time : null;
}

/** "HH:MM" → 자정부터 분. 아니면 null. */
export function timeMin(t) {
  const m = /^(\d{2}):(\d{2})$/.exec(t || "");
  return m ? +m[1] * 60 + +m[2] : null;
}

/** 마감 시간 선택칸 값: 07:00 ~ 22:00, 30분 단위. 지금 값이 목록에 없으면 끼워 넣는다. */
export function timeOptions(current = null) {
  const out = [];
  for (let m = 7 * 60; m <= 22 * 60; m += 30) out.push(`${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`);
  if (current && !out.includes(current)) { out.push(current); out.sort(); }
  return out;
}

/** 정렬 열쇠: 마감일, 같은 날은 이른 시각 먼저, 시간 없음은 그날 맨 뒤, 마감 미정은 마지막. */
export function dueSortKey(task) {
  return `${task.dueDate || "9999-99-99"} ${task.dueDate && task.dueTime ? task.dueTime : "99:99"}`;
}

/** 보이는 글: "12/18" 또는 "12/18 15:00". 마감일이 없으면 "". */
export function dueText(date, time) {
  if (!date) return "";
  return time ? `${md(date)} ${time}` : md(date);
}

/** "1/4 ~1/5"처럼 앞 낱말이 날짜면 기간으로 쓴 것이다. 괄호·요일("(1/4", "1/4(월)")은 떼고 본다. */
function endsWithDate(before, parseDate) {
  const w = (before.trim().split(/\s+/).pop() || "").replace(/^[^\d]+/, "").replace(/\([^)]*\)$/, "");
  return /[./-]/.test(w) && !!parseDate(w);
}

/**
 * 한 줄 빠른 추가: `[부서] 업무 내용 ~9/25 15시`. "~날짜" 바로 뒤에 시각이 있으면 함께 읽는다.
 * 괄호 안에 마감만 쓴 것("(~9/25)", "(~9/25 15시)")도 읽고 괄호째 뺀다.
 * 마감으로 읽는 "~날짜"는 맨 앞이나 띄어쓰기 뒤(또는 그런 괄호 안)에 있고 기간("1/4~1/5", "1/4 ~1/5")이 아닌 것뿐이다. 그 밖의 ~는 글 그대로 둔다.
 * parseDate: 날짜 글 → "YYYY-MM-DD"|null (오늘 기준 연도 계산은 화면 쪽에서)
 * readDue: false면 마감을 읽지 않는다(날짜 칸을 직접 골랐을 때)
 * readDept: false면 [부서]를 읽지 않고 글에 둔다(편집 — 부서 칸이 따로 있다)
 * → { dept, due, time, title } 또는 null(제목 없음)
 */
export function parseQuickAdd(str, parseDate, { readDue = true, readDept = true } = {}) {
  let s = (str || "").trim();
  if (!s) return null;
  let dept = "", due = null, time = null;
  const dm = readDept && s.match(/\[([^\]]+)\]/);
  if (dm) { dept = dm[1].trim(); s = s.replace(dm[0], " "); }
  for (const tm of readDue ? s.matchAll(/~(\S+)/g) : []) {
    const paren = /\(\s*$/.exec(s.slice(0, tm.index));
    if (paren) {
      const m = /^~([^\s()]+)([^()]*)\)/.exec(s.slice(tm.index));
      const d = m && parseDate(m[1]);
      const t = m && m[2].trim() ? normTime(m[2]) : null;
      if (!d || (m[2].trim() && !t) || endsWithDate(s.slice(0, paren.index), parseDate)) continue;
      due = d; time = t;
      s = s.slice(0, paren.index) + " " + s.slice(tm.index + m[0].length);
      break;
    }
    if (tm.index > 0 && !/\s/.test(s[tm.index - 1])) continue;
    const d = parseDate(tm[1]);
    if (!d || endsWithDate(s.slice(0, tm.index), parseDate)) continue;
    due = d;
    let end = tm.index + tm[0].length;
    const r = readTime(s.slice(end));
    // "~9/25 15시" — 시각 다음은 글 끝이거나 띄어쓰기여야 한다("~9/25 3시간 걸림"은 시각 아님)
    if (r && /^(\s|$)/.test(s.slice(end + r.length))) { time = r.time; end += r.length; }
    s = s.slice(0, tm.index) + " " + s.slice(end);
    break;
  }
  const title = s.replace(/\s+/g, " ").trim();
  return title ? { dept, due, time, title } : null;
}

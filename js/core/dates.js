// 날짜·주차 유틸 (순수 함수). CLAUDE.md 3장·5.4장 기준.
// 규칙: 주차는 월요일 시작~일요일 종료, 화면 표시는 월~금.
//      주차 ID = 그 주 월요일의 로컬 날짜 문자열(YYYY-MM-DD).
//      소속 월·N주차 = "그 주 목요일이 속한 월"에서 몇 번째 목요일인지.
//      모든 날짜는 로컬 날짜 문자열로만 다루고 타임존 변환을 하지 않는다.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** "YYYY-MM-DD" → 로컬 자정 Date. 잘못된 형식이면 예외. */
export function toDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) throw new Error("날짜 형식은 YYYY-MM-DD 여야 합니다: " + dateStr);
  const [, y, mo, d] = m;
  return new Date(Number(y), Number(mo) - 1, Number(d));
}

/** Date → "YYYY-MM-DD" (로컬 기준, 타임존 변환 없음). */
export function fmt(date) {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/** 며칠 더하기(음수 가능). 새 "YYYY-MM-DD" 반환. */
export function addDays(dateStr, n) {
  const dt = toDate(dateStr);
  dt.setDate(dt.getDate() + n);
  return fmt(dt);
}

/** 요일 인덱스: 월=0 … 일=6 (월요일 시작 기준). */
function mondayIndex(date) {
  return (date.getDay() + 6) % 7; // getDay: 일=0..토=6
}

/** 그 날짜가 속한 주차 ID(그 주 월요일). */
export function weekIdOf(dateStr) {
  const dt = toDate(dateStr);
  dt.setDate(dt.getDate() - mondayIndex(dt));
  return fmt(dt);
}

/** 주차의 월~금 5일 날짜 배열. */
export function weekDaysMonToFri(weekId) {
  return [0, 1, 2, 3, 4].map((i) => addDays(weekId, i));
}

/** 주차의 월~일 7일 날짜 배열. */
export function weekDaysMonToSun(weekId) {
  return [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(weekId, i));
}

/** 주차 이동: n주 뒤(음수면 앞). */
export function addWeeks(weekId, n) {
  return addDays(weekId, n * 7);
}

/** 두 주차 사이의 주 수(b - a). 같은 주차면 0. */
export function weeksBetween(weekIdA, weekIdB) {
  const a = toDate(weekIdOf(weekIdA));
  const b = toDate(weekIdOf(weekIdB));
  return Math.round((b.getTime() - a.getTime()) / (7 * MS_PER_DAY));
}

/** 두 날짜 사이의 일수(b - a). 같은 날이면 0, b가 미래면 양수. */
export function diffDays(aStr, bStr) {
  const a = toDate(aStr);
  const b = toDate(bStr);
  return Math.round((b.getTime() - a.getTime()) / MS_PER_DAY);
}

/** 요일 문자열: "mon".."sun". */
const DOW = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export function weekdayKey(dateStr) {
  return DOW[mondayIndex(toDate(dateStr))];
}

/** 그 주 목요일의 소속 정보: { year, month, nth }. nth = 그 달의 몇 번째 목요일. */
export function thursdayInfo(weekId) {
  const thu = toDate(addDays(weekId, 3)); // 월+3 = 목
  const year = thu.getFullYear();
  const month = thu.getMonth() + 1;
  const nth = Math.floor((thu.getDate() - 1) / 7) + 1;
  return { year, month, nth };
}

/** "9/14" 형태(월/일, 앞자리 0 없음). */
export function md(dateStr) {
  const dt = toDate(dateStr);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

/** 주차 표시 라벨. 예: "2026년 9월 3주차 (9/14~9/18)". */
export function weekLabel(weekId) {
  const { year, month, nth } = thursdayInfo(weekId);
  const days = weekDaysMonToFri(weekId);
  return `${year}년 ${month}월 ${nth}주차 (${md(days[0])}~${md(days[4])})`;
}

/** 기기의 오늘 날짜 문자열. (테스트에서 주입할 수 있도록 인자로 Date 허용) */
export function todayStr(now = new Date()) {
  return fmt(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
}

// ── 날짜 글 읽기 (2026-12-16: 화면 코드에서 옮김 — 화면과 MCP가 같은 규칙으로 읽게) ──
const pad2 = (n) => String(n).padStart(2, "0");

/** "YYYY-MM-DD"이고 실제 있는 날짜면 그대로, 아니면 null */
export function strictDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((v || "").trim());
  if (!m) return null;
  const dt = new Date(+m[1], +m[2] - 1, +m[3]);
  return (dt.getMonth() + 1 === +m[2] && dt.getDate() === +m[3]) ? m[0] : null;
}

/** 연도 없이 쓴 날짜는 오늘에서 가까운 쪽으로: 반년 넘게 지난 날짜면 내년으로 본다(12월에 "1/5" → 다음 해 1월 5일) */
function nearYear(mm, dd, today) {
  const y = +today.slice(0, 4);
  const d = strictDate(`${y}-${pad2(mm)}-${pad2(dd)}`);
  if (!d) return null;
  return addDays(d, 183) < today ? strictDate(`${y + 1}-${pad2(mm)}-${pad2(dd)}`) : d;
}

/** 9.25 · 9/25 · 0925 · 20260925 · 2026.9.25 → "YYYY-MM-DD"|null */
export function parseLooseDate(x, today) {
  const s = (x || "").trim();
  const ymd = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (ymd) return strictDate(`${ymd[1]}-${pad2(ymd[2])}-${pad2(ymd[3])}`);
  const md2 = s.match(/^(\d{1,2})[./-](\d{1,2})$/);
  if (md2) return nearYear(+md2[1], +md2[2], today);
  if (!/^\d+$/.test(s)) return null;
  if (s.length === 8) return strictDate(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`);
  if (s.length === 4) return nearYear(+s.slice(0, 2), +s.slice(2), today);
  return null;
}

/** 날짜 칸 값 읽기: 정식 형식이 아니면 느슨하게 */
export function normDate(v, today) { return strictDate(v) || parseLooseDate(v, today); }

/** 다가오는 날을 부르는 말: 내일 / 월요일 / (이레 넘게 남으면) 1/12 */
export function dayWord(today, date) {
  const n = diffDays(today, date);
  return n === 1 ? "내일" : n < 7 ? "일월화수목금토"[toDate(date).getDay()] + "요일" : md(date);
}

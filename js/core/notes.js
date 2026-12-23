// 회의·연수 메모 (순수 함수). CLAUDE.md 4.5장, 8.6장 예외.
import { toDate, md, addDays, weekDaysMonToSun } from "./dates.js?v=86";
import { noteFallbackName } from "./modules.js?v=86";

export const NOTE_KIND = { meeting: "회의", training: "연수", etc: "기타" };
const WD = ["일", "월", "화", "수", "목", "금", "토"];

/** "9/15(화)" */
export function dayLabel(dateStr) {
  return `${md(dateStr)}(${WD[toDate(dateStr).getDay()]})`;
}

/** 제목을 비워두면 쓰는 자동 제목: "9/15(화) 회의". settings를 주면 바꾼 종류 이름을 쓰고, 종류를 하나만 쓰면 "9/15(화) 메모"(1.18.0) */
export function autoNoteTitle(note, settings) {
  return `${dayLabel(note.date)} ${settings ? noteFallbackName(settings, note.kind) : NOTE_KIND[note.kind] || "메모"}`;
}

/** 보고 있는 주차의 기본 날짜: 오늘이 그 주(월~일) 안이면 오늘, 아니면 그 주 월요일 */
export function defaultNoteDate(weekId, today) {
  return today >= weekId && today <= addDays(weekId, 6) ? today : weekId;
}

/** 날짜 선택지: 그 주 월~일 → [{ value, label }] */
export function noteDateOptions(weekId) {
  return weekDaysMonToSun(weekId).map((d) => ({ value: d, label: dayLabel(d) }));
}

/** 메모가 비었는지(제목·본문·연결 모두 없음). 빈 새 메모는 저장하지 않는다. */
export function isEmptyNote(n) {
  return !((n.title || "").trim() || (n.body || "").trim() || (n.relatedTaskIds || []).length);
}

/** [두 내용 모두 남기기]: 이 기기 본문 + 구분선 + 다른 기기 본문 (8.6) */
export function joinNoteBodies(mine, theirs) {
  const a = (mine || "").replace(/\s+$/, ""), b = (theirs || "").replace(/\s+$/, "");
  if (!a) return b;
  if (!b || a === b) return a;
  return `${a}\n\n──────── 다른 기기에서 수정한 내용 ────────\n${b}`;
}

/**
 * "- " 목록 줄에서 줄바꿈(4.5). value·커서 위치(pos)를 받아 새 값과 커서를 돌려준다.
 * 목록 줄이 아니면 null(기본 줄바꿈). 내용 없는 "- "에서 줄바꿈하면 목록을 끝낸다.
 */
export function listEnter(value, pos) {
  const lineStart = value.lastIndexOf("\n", pos - 1) + 1;
  const cur = value.slice(lineStart, pos);
  const m = /^(\s*-\s+)/.exec(cur);
  if (!m) return null;
  if (cur.trim() === "-") return { value: value.slice(0, lineStart) + value.slice(pos), pos: lineStart };
  const ins = "\n" + m[1];
  return { value: value.slice(0, pos) + ins + value.slice(pos), pos: pos + ins.length };
}

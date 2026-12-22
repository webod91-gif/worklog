// 업무 이력 검색 (순수 함수). CLAUDE.md 6장.
import { thursdayInfo, weekIdOf } from "./dates.js?v=78";
import { deferralCount } from "./rules.js?v=78";
import { scoped } from "./modules.js?v=78";

const FIELD_LABEL = {
  title: "제목",
  memo: "업무 메모",
  department: "요청부서",
  waitingFor: "대기 대상",
  progress: "진행",
  nextPlan: "다음 주 계획",
  comment: "주차별 코멘트",
  noteTitle: "메모 제목",
  noteBody: "메모 본문",
};

/** "9월 3주차" 형태(연도 생략). */
export function weekLabelShort(weekId) {
  const { month, nth } = thursdayInfo(weekId);
  return `${month}월 ${nth}주차`;
}

/** 한 업무의 검색 대상 필드 모으기(주차별 entry 포함). */
function taskFields(task, entriesByKey) {
  const out = [];
  if (task.title) out.push({ field: "title", text: task.title });
  if (task.memo) out.push({ field: "memo", text: task.memo });
  if (task.department) out.push({ field: "department", text: task.department });
  if (task.waitingFor) out.push({ field: "waitingFor", text: task.waitingFor });
  for (const [key, e] of Object.entries(entriesByKey)) {
    if (!e || e.deleted) continue;
    const sep = key.lastIndexOf("|");
    if (key.slice(0, sep) !== task.id) continue;
    const weekId = key.slice(sep + 1);
    if (e.progress) out.push({ field: "progress", weekId, text: e.progress });
    if (e.nextPlan) out.push({ field: "nextPlan", weekId, text: e.nextPlan });
    if (e.comment) out.push({ field: "comment", weekId, text: e.comment });
  }
  return out;
}

function noteFields(note) {
  const out = [];
  if (note.title) out.push({ field: "noteTitle", text: note.title });
  if (note.body) out.push({ field: "noteBody", text: note.body });
  return out;
}

/** 일치 문구 주변을 잘라 스니펫 생성. */
function makeSnippet(text, words, radius = 30) {
  const low = text.toLowerCase();
  let idx = -1, len = 0;
  for (const w of words) {
    const i = low.indexOf(w);
    if (i >= 0 && (idx < 0 || i < idx)) { idx = i; len = w.length; }
  }
  if (idx < 0) return { snippet: text.slice(0, radius * 2).replace(/\n/g, " "), match: "" };
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + len + radius);
  let s = text.slice(start, end).replace(/\n/g, " ");
  if (start > 0) s = "…" + s;
  if (end < text.length) s = s + "…";
  return { snippet: s, match: text.substr(idx, len) };
}

/** 키워드를 소문자 단어 배열로. */
function parseWords(keyword) {
  return (keyword || "").toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * 필드 목록에서 모든 단어(AND)가 어딘가에 있으면 일치.
 * 반환: 매칭된 필드들의 스니펫 배열(키워드 없으면 []), 또는 미일치 시 null.
 */
function matchFields(fields, words) {
  if (words.length === 0) return [];
  const low = fields.map((f) => ({ ...f, low: (f.text || "").toLowerCase() }));
  const allCovered = words.every((w) => low.some((f) => f.low.includes(w)));
  if (!allCovered) return null;
  return low
    .filter((f) => words.some((w) => f.low.includes(w)))
    .map((f) => {
      const { snippet, match } = makeSnippet(f.text, words);
      return {
        field: f.field,
        fieldLabel: FIELD_LABEL[f.field] || f.field,
        weekId: f.weekId || null,
        weekLabel: f.weekId ? weekLabelShort(f.weekId) : null,
        snippet,
        match,
      };
    });
}

/** 업무의 상태가 상태 필터에 맞는지. status: "active"|"waiting"|"closed"|"all" */
function statusMatch(task, status) {
  if (status === "all" || !status) return true;
  const done = task.status === "done" || task.status === "stopped";
  if (status === "closed") return done;
  if (status === "active") return !done; // 완료·중단 제외
  if (status === "waiting") return task.type === "adhoc" && task.status === "waiting";
  return true;
}

/** 날짜 기준값 추출. dateBasis에 따라 업무/entry에서 날짜(들)을 뽑는다. */
function taskDates(task, entriesByKey, dateBasis) {
  switch (dateBasis) {
    case "created": return [(task.createdAt || "").slice(0, 10)].filter(Boolean);
    case "done": return [task.doneDate || task.stoppedDate].filter(Boolean);
    case "due": return [task.dueDate || task.targetDate].filter(Boolean);
    case "endDate":
    case "recordWeek": {
      const dates = [];
      for (const [key, e] of Object.entries(entriesByKey)) {
        if (!e || e.deleted) continue;
        const sep = key.lastIndexOf("|");
        if (key.slice(0, sep) !== task.id) continue;
        if (dateBasis === "recordWeek") dates.push(key.slice(sep + 1));
        else if (e.endDate) dates.push(e.endDate);
      }
      return dates;
    }
    default: return [];
  }
}

function inPeriod(dates, from, to) {
  if (!from && !to) return true;
  return dates.some((d) => (!from || d >= from) && (!to || d <= to));
}

/** 프로젝트가 지연(red) 신호 이력을 가졌는지. */
function hasDelayHistory(task, entriesByKey) {
  if (task.type !== "project") return false;
  for (const [key, e] of Object.entries(entriesByKey)) {
    const sep = key.lastIndexOf("|");
    if (key.slice(0, sep) !== task.id) continue;
    if (e && !e.deleted && e.health === "red") return true;
  }
  return false;
}

/**
 * 검색 실행.
 * data: { tasks: [], entries: {key:Entry}, notes: {id:Note} }
 * query: { keyword, kinds:["project","recurring","adhoc","note"], status,
 *          dateBasis, from, to, delayedOnly, deferredOnly }
 * 반환: [{ kind, id, item, matches:[...] }]  (등록/작성 최신순 기본)
 */
export function search(data, query = {}) {
  data = scoped(data); // 끈 구분은 검색 결과에 나오지 않는다(1.18.0)
  const words = parseWords(query.keyword);
  const kinds = query.kinds && query.kinds.length ? query.kinds : ["project", "recurring", "adhoc", "note"];
  const entries = data.entries || {};
  const results = [];

  for (const task of data.tasks || []) {
    if (task.deleted) continue;
    if (!kinds.includes(task.type)) continue;
    if (!statusMatch(task, query.status)) continue;
    if (query.delayedOnly && !hasDelayHistory(task, entries)) continue;
    if (query.deferredOnly && deferralCount(task.dueHistory) < 1) continue;
    if (query.dateBasis && (query.from || query.to)) {
      if (!inPeriod(taskDates(task, entries, query.dateBasis), query.from, query.to)) continue;
    }
    const matches = matchFields(taskFields(task, entries), words);
    if (matches === null) continue; // 키워드 미일치
    results.push({ kind: task.type, id: task.id, item: task, matches, sortKey: task.createdAt || "" });
  }

  if (kinds.includes("note")) {
    for (const note of Object.values(data.notes || {})) {
      if (!note || note.deleted) continue;
      if (query.status && query.status !== "all") continue; // 메모는 상태 필터 대상 아님
      if (query.dateBasis === "noteDate" && (query.from || query.to)) {
        if (!inPeriod([note.date].filter(Boolean), query.from, query.to)) continue;
      } else if (query.dateBasis === "recordWeek" && (query.from || query.to)) {
        if (!inPeriod([note.weekId].filter(Boolean), query.from, query.to)) continue; // 메모가 기록된 주차
      } else if (query.dateBasis && (query.from || query.to)) {
        continue; // 메모는 등록/완료/마감 기준에 해당 없음
      }
      const matches = matchFields(noteFields(note), words);
      if (matches === null) continue;
      results.push({ kind: "note", id: note.id, item: note, matches, sortKey: note.createdAt || note.date || "" });
    }
  }

  results.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));
  return results.map(({ sortKey, ...r }) => r);
}

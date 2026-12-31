// 스키마 버전·마이그레이션 (순수 함수). CLAUDE.md 9장·17.4장.

import { isNoteKindValue } from "./modules.js?v=95";

export const CURRENT_SCHEMA_VERSION = 4;

/** 신규·빈 데이터 구조. */
export function emptyData(nowIso = new Date().toISOString(), device = "") {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { createdAt: nowIso, updatedAt: nowIso, lastDevice: device },
    settings: { departments: [], updatedAt: nowIso },
    weeks: [],
    weekLog: {}, // 주차별 마지막 생성·삭제 기록 (v3)
    tasks: [],
    entries: {},
    notes: {},
  };
}

// 버전 N → N+1 변환 함수. (아직 실제 구버전은 없으나 골격을 둔다.)
const MIGRATIONS = {
  1: (d) => ({ ...d, schemaVersion: 2 }),
  2: (d) => ({ ...d, weekLog: {}, schemaVersion: 3 }), // 주차 삭제 기록
  3: (d) => ({ ...d, schemaVersion: 4 }), // 메모 종류를 더할 수 있음(k_xxxx, 1.21.0). 바꿀 기록은 없고, 업데이트 전 앱이 새 종류 메모를 거부하지 않고 새로고침을 안내하게 번호만 올린다
};

/** 구버전이 더 높은 schemaVersion을 만나면 던지는 오류. (17.4: 저장 금지) */
export class NewerSchemaError extends Error {
  constructor() {
    super("이 기록은 더 최신 버전에서 저장되었습니다. 앱을 새로고침해 최신 버전으로 업데이트하세요.");
    this.name = "NewerSchemaError";
  }
}

/** 불러온 데이터를 현재 스키마로 올린다. 필수 필드도 보정. */
export function migrate(data) {
  if (!record(data)) throw new Error("데이터 형식이 올바르지 않습니다.");
  let v = data.schemaVersion === undefined ? 1 : data.schemaVersion;
  if (!Number.isInteger(v) || v < 1) throw new Error("데이터 버전이 올바르지 않습니다.");
  // 구버전의 누락 필드는 허용하되, 존재하는 손상된 컬렉션은 조용히 빈 데이터로 바꾸지 않는다.
  if (data.tasks !== undefined && (!Array.isArray(data.tasks) || data.tasks.some(t => !record(t))))
    throw new Error("업무 데이터 형식이 올바르지 않습니다.");
  for (const k of ["entries", "notes", "weekLog"]) {
    if (data[k] !== undefined && (!record(data[k]) || Object.values(data[k]).some(x => !record(x))))
      throw new Error("기록 데이터 형식이 올바르지 않습니다.");
  }
  if (data.weeks !== undefined && !Array.isArray(data.weeks)) throw new Error("주차 데이터 형식이 올바르지 않습니다.");
  if (v > CURRENT_SCHEMA_VERSION) throw new NewerSchemaError();

  let d = { ...data };
  while (v < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error("마이그레이션 경로가 없습니다: v" + v);
    d = step(d);
    v = d.schemaVersion || v + 1;
  }

  // 필수 필드 보정(누락 대비)
  d.schemaVersion = CURRENT_SCHEMA_VERSION;
  d.meta = d.meta || { createdAt: "", updatedAt: "", lastDevice: "" };
  d.settings = d.settings || { departments: [], updatedAt: d.meta.updatedAt || "" };
  if (!Array.isArray(d.settings.departments)) d.settings.departments = [];
  d.weeks = Array.isArray(d.weeks) ? d.weeks : [];
  d.weekLog = d.weekLog && typeof d.weekLog === "object" ? d.weekLog : {};
  d.tasks = Array.isArray(d.tasks) ? d.tasks : [];
  d.entries = d.entries && typeof d.entries === "object" ? d.entries : {};
  d.notes = d.notes && typeof d.notes === "object" ? d.notes : {};
  return d;
}

function record(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }
function date(x) {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
  const d = new Date(x + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === x;
}
function key(x) { return typeof x === "string" && x.trim() !== "" && !["__proto__", "constructor", "prototype"].includes(x) && !x.includes("|"); }
function ensure(ok, label) { if (!ok) throw new Error("백업 형식 오류: " + label); }
const textOrEmpty = x => x == null || typeof x === "string";
const dateOrEmpty = x => x == null || x === "" || date(x);

/** 사용자가 가져오거나 복원할 파일: 일반 마이그레이션보다 엄격히 검사한다.
 *  유효한 빈 백업도 허용한다. 임의 JSON/잘못된 ID/레코드는 교체 전에 거부한다.
 */
export function validateBackup(raw) {
  ensure(record(raw), "최상위 객체");
  if (Number.isInteger(raw.schemaVersion) && raw.schemaVersion > CURRENT_SCHEMA_VERSION) throw new NewerSchemaError();
  ensure(Array.isArray(raw.tasks) && Array.isArray(raw.weeks) && record(raw.entries) && record(raw.notes), "업무·주차·기록·메모 구조");
  const d = migrate(raw);
  ensure(d.weeks.every(date), "주차");
  ensure(new Set(d.weeks).size === d.weeks.length, "중복 주차");
  ensure(d.settings.departments.every(x => typeof x === "string"), "요청부서");
  ensure(d.settings.noteKinds === undefined || (record(d.settings.noteKinds) && Object.entries(d.settings.noteKinds).every(([k, v]) => isNoteKindValue(k) && record(v) && textOrEmpty(v.label) && (v.order === undefined || Number.isFinite(v.order)))), "메모 종류");
  ensure(d.settings.leaves === undefined || (Array.isArray(d.settings.leaves) && d.settings.leaves.every(l => record(l) && date(l.start) && date(l.end) && ["full","am","pm"].includes(l.kind))), "휴가 일정");
  const ids = new Set();
  const statuses = { project:["active","hold","done"], recurring:["active","stopped"], adhoc:["todo","doing","waiting","done"] };
  for (const t of d.tasks) {
    ensure(key(t.id) && !ids.has(t.id), "업무 ID"); ids.add(t.id);
    ensure(Object.hasOwn(statuses,t.type) && statuses[t.type].includes(t.status), "업무 구분·상태");
    ensure(typeof t.title === "string" && date(t.createdWeek), "업무명·등록 주차");
    ensure(["memo","department","waitingFor"].every(k => textOrEmpty(t[k])), "업무 텍스트");
    ensure(["targetDate","dueDate","doneDate","doneWeek","waitingSince","stoppedDate","stoppedWeek"].every(k => dateOrEmpty(t[k])), "업무 날짜");
    if(t.type === "recurring") ensure(["daily","weekly","biweekly","monthly"].includes(t.cycle) && date(t.startDate), "반복 업무 주기");
    ensure(t.dueTime == null || /^([01]\d|2[0-3]):[0-5]\d$/.test(t.dueTime), "마감 시간");
    if(t.dueHistory !== undefined) ensure(Array.isArray(t.dueHistory) && t.dueHistory.every(h => record(h) && dateOrEmpty(h.from) && dateOrEmpty(h.to)), "마감 변경 이력");
    ensure(t.deleted === undefined || typeof t.deleted === "boolean", "삭제 상태");
    ensure(t.projectId == null || (key(t.projectId) && t.type !== "project"), "딸린 프로젝트");
    ensure(t.reviewAfter == null || (date(t.reviewAfter) && t.type === "project"), "프로젝트 다음 점검일");
  }
  for(const [k,e] of Object.entries(d.entries)) {
    ensure(key(e.taskId) && date(e.weekId) && k === e.taskId + "|" + e.weekId, "주차 기록 ID");
    ensure(["comment","progress","nextPlan"].every(k => textOrEmpty(e[k])), "주차 기록 텍스트");
    if(e.checks !== undefined) ensure(record(e.checks) && Object.values(e.checks).every(x => typeof x === "boolean"), "반복 체크");
    ensure(e.doneDate == null || date(e.doneDate), "반복 수행 날짜");
  }
  for(const [k,n] of Object.entries(d.notes)) {
    ensure(key(n.id) && k === n.id && date(n.weekId) && date(n.date), "메모 ID·날짜");
    ensure(isNoteKindValue(n.kind) && textOrEmpty(n.title) && textOrEmpty(n.body), "메모 유형·본문");
    if(n.relatedTaskIds !== undefined) ensure(Array.isArray(n.relatedTaskIds) && n.relatedTaskIds.every(key), "메모 연결");
  }
  for(const [k,l] of Object.entries(d.weekLog)) ensure(date(k) && typeof l.deleted === "boolean" && typeof l.at === "string", "주차 변경 이력");
  return d;
}

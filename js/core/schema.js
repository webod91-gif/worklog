// 스키마 버전·마이그레이션 (순수 함수). CLAUDE.md 9장·17.4장.

export const CURRENT_SCHEMA_VERSION = 3;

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
};

/** 구버전이 더 높은 schemaVersion을 만나면 던지는 오류. (17.4: 저장 금지) */
export class NewerSchemaError extends Error {
  constructor() {
    super("이 데이터는 더 최신 버전에서 저장되었습니다. 앱을 새로고침해 최신 버전으로 업데이트하세요.");
    this.name = "NewerSchemaError";
  }
}

/** 불러온 데이터를 현재 스키마로 올린다. 필수 필드도 보정. */
export function migrate(data) {
  if (!data || typeof data !== "object") throw new Error("데이터 형식이 올바르지 않습니다.");
  let v = data.schemaVersion || 1;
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

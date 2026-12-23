// 쓰는 기능 고르기 (순수 함수). 기획안 docs/CUSTOMIZATION-CONCEPT.md, 앱 1.18.0.
// - settings.modules = { project, recurring, note, report } — false면 끈 것. 없으면 모두 켬
// - settings.noteKinds = { meeting|training|etc|k_xxxx: { label, hidden } } — 메모 종류의 화면 이름·숨김.
//   기본 세 종류의 저장 값(meeting·training·etc)은 그대로 둔다. 1.21.0부터 사용자가 종류를 더할 수 있고(k_ + 영숫자),
//   이 값을 받으려고 schemaVersion을 4로 올렸다(17.4: 업데이트 전 앱은 새로고침 안내를 보이고 저장하지 않는다).
//   더한 종류의 순서는 각 종류의 order(숫자, 작을수록 앞)로 정한다 — 객체 키 순서에 기대지 않는다.
// 끈 기능의 기록은 지우지 않고 숨기기만 한다. 주간 업무(adhoc)는 끌 수 없다.

export const MODULES = ["project", "recurring", "note", "report"];
export const MODULE_LABEL = { project: "프로젝트", recurring: "반복 업무", note: "메모", report: "보고서" };
export const NOTE_KIND_IDS = ["meeting", "training", "etc"];
export const NOTE_KIND_DEFAULT = { meeting: "회의", training: "연수", etc: "기타" };
export const NOTE_KIND_MAX = 10; // 종류 이름 글자 수
export const NOTE_KIND_LIMIT = 8; // 종류는 모두 합쳐 8개까지(1.21.0)
/** 사용자가 더한 종류의 저장 값 모양 */
export const isCustomKind = (k) => typeof k === "string" && /^k_[a-z0-9]{4,12}$/.test(k);
/** 메모에 저장할 수 있는 종류 값인지(schema.js도 이 규칙으로 검사) */
export const isNoteKindValue = (k) => NOTE_KIND_IDS.includes(k) || isCustomKind(k);

// 전체 기록(tasks·settings가 있는 것)이면 그 settings, 아니면 settings 자체로 본다
const settingsOf = (x) => (!x ? {} : ("tasks" in x || "settings" in x) ? x.settings || {} : x);

/** 이 기능을 쓰는지. dataOrSettings: 전체 기록 또는 settings. 주간 업무는 늘 켬 */
export function isOn(dataOrSettings, m) {
  if (m === "adhoc") return true;
  const mods = settingsOf(dataOrSettings).modules;
  return !mods || mods[m] !== false;
}

/** 켠 업무 구분(화면 순서): ["project","recurring","adhoc"] 중 */
export function taskTypesOn(dataOrSettings) {
  return ["project", "recurring", "adhoc"].filter((t) => isOn(dataOrSettings, t));
}

/** 모두 켜 두었는지(기본 상태) */
export function allOn(dataOrSettings) {
  return MODULES.every((m) => isOn(dataOrSettings, m));
}

/**
 * 끈 구분을 뺀 읽기용 보기. 업무·메모 객체는 원본과 같은 것을 가리키므로 고치면 원본이 바뀐다.
 * '오늘' 묶음·업무 매니저·주간 마감 점검·보고서·검색·완료 화면이 이 보기로 계산한다.
 */
export function scoped(data) {
  if (!data || allOn(data)) return data;
  const s = data.settings;
  return {
    ...data,
    tasks: data.tasks.filter((t) => t.type === "adhoc" || isOn(s, t.type)),
    notes: isOn(s, "note") ? data.notes : {},
  };
}

/** 끌 때 숨겨 둘 기록 수(삭제한 것은 빼고) */
export function recordCount(data, m) {
  if (m === "note") return Object.values(data.notes || {}).filter((n) => n && !n.deleted).length;
  if (m === "project" || m === "recurring") return data.tasks.filter((t) => t.type === m && !t.deleted).length;
  return 0;
}

// ── 메모 종류 ──

/** 종류 하나의 화면 이름. 비었거나 잘못된 값이면 기본 이름 */
export function noteKindLabel(dataOrSettings, kind) {
  const nk = settingsOf(dataOrSettings).noteKinds;
  const v = nk && nk[kind] && typeof nk[kind].label === "string" ? nk[kind].label.trim() : "";
  return v || NOTE_KIND_DEFAULT[kind] || "메모";
}

/** 모든 종류의 저장 값(숨긴 것 포함): 기본 세 종류 + 더한 종류(넣은 순서) */
export function noteKindIds(dataOrSettings) {
  const nk = settingsOf(dataOrSettings).noteKinds || {};
  const custom = Object.keys(nk).filter((k) => isCustomKind(k) && nk[k] && typeof nk[k] === "object");
  const ord = (k) => (Number.isFinite(nk[k].order) ? nk[k].order : Infinity);
  custom.sort((a, b) => ord(a) - ord(b) || (a < b ? -1 : a > b ? 1 : 0));
  return [...NOTE_KIND_IDS, ...custom];
}

/** 고를 수 있는(숨기지 않은) 종류: [{ value, label }]. 모두 숨겨져 있으면 첫 종류 하나를 살린다 */
export function noteKinds(dataOrSettings) {
  const nk = settingsOf(dataOrSettings).noteKinds || {};
  const shown = noteKindIds(dataOrSettings).filter((k) => !(nk[k] && nk[k].hidden));
  return (shown.length ? shown : [NOTE_KIND_IDS[0]]).map((value) => ({ value, label: noteKindLabel(dataOrSettings, value) }));
}

/** 종류를 둘 이상 쓰는지 — 하나면 종류 고르기 칸·종류 표시를 숨긴다(자유 메모) */
export function noteKindsShown(dataOrSettings) {
  return noteKinds(dataOrSettings).length > 1;
}

/** 새 메모의 기본 종류 */
export function defaultNoteKind(dataOrSettings) {
  return noteKinds(dataOrSettings)[0].value;
}

/** 메모 종류를 기본(회의·연수·기타, 모두 보임) 그대로 쓰는지 — 회의용 문구를 쓸지 정한다 */
export function noteKindsDefault(dataOrSettings) {
  return NOTE_KIND_IDS.every((k) => noteKindLabel(dataOrSettings, k) === NOTE_KIND_DEFAULT[k])
    && noteKinds(dataOrSettings).length === NOTE_KIND_IDS.length
    && noteKinds(dataOrSettings).every((k) => NOTE_KIND_IDS.includes(k.value));
}

/** 메모 섹션·메뉴 이름 */
export function noteSectionName(dataOrSettings) {
  return noteKindsDefault(dataOrSettings) ? "회의·연수 메모" : "메모";
}

/** 입력줄 종류 버튼·보고서 머리처럼 짧게 부르는 이름 */
export function noteShortName(dataOrSettings) {
  return noteKindsDefault(dataOrSettings) ? "회의·연수" : "메모";
}

/** 메모 한 건 옆에 붙이는 종류 글자 — 종류를 하나만 쓰면 "" */
export function noteKindTag(dataOrSettings, kind) {
  return noteKindsShown(dataOrSettings) ? noteKindLabel(dataOrSettings, kind) : "";
}

/** 제목이 없을 때 대신 쓰는 이름: 종류를 하나만 쓰면 "메모" */
export function noteFallbackName(dataOrSettings, kind) {
  return noteKindTag(dataOrSettings, kind) || "메모";
}

/** settings.noteKinds를 바로잡아 돌려준다(이름 앞뒤 공백·길이, 적어도 하나는 보이게, 모두 8개까지). 기본과 같으면 undefined
 *  더한 종류는 이름이 비면 버린다(새 종류 칸을 비워 둔 채 저장한 경우) */
export function normalizeNoteKinds(nk) {
  const out = {};
  const clean = (src) => (src && typeof src.label === "string" ? src.label.trim().replace(/\s+/g, " ").slice(0, NOTE_KIND_MAX) : "");
  for (const k of NOTE_KIND_IDS) {
    const src = nk && nk[k] ? nk[k] : {};
    out[k] = { label: clean(src) || NOTE_KIND_DEFAULT[k], hidden: !!src.hidden };
  }
  const custom = noteKindIds({ noteKinds: nk || {} }).filter(isCustomKind);
  custom.forEach((k, i) => {
    if (Object.keys(out).length >= NOTE_KIND_LIMIT) return;
    const label = clean(nk[k]);
    if (label) out[k] = { label, hidden: !!nk[k].hidden, order: Number.isFinite(nk[k].order) ? nk[k].order : i + 1 };
  });
  const ids = Object.keys(out);
  if (ids.every((k) => out[k].hidden)) out[NOTE_KIND_IDS[0]].hidden = false;
  const same = ids.length === NOTE_KIND_IDS.length && NOTE_KIND_IDS.every((k) => out[k].label === NOTE_KIND_DEFAULT[k] && !out[k].hidden);
  return same ? undefined : out;
}

/** 새 종류의 저장 값. rand: 0~1 난수 함수(테스트용) */
export function newNoteKindId(existing = [], rand = Math.random) {
  for (;;) {
    let id = "k_";
    for (let i = 0; i < 6; i++) id += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(rand() * 36)];
    if (!existing.includes(id)) return id;
  }
}

/** 새로 더할 종류의 order: 지금 가장 뒤 종류 다음 */
export function nextNoteKindOrder(nk) {
  const os = Object.entries(nk || {}).filter(([k, v]) => isCustomKind(k) && v && Number.isFinite(v.order)).map(([, v]) => v.order);
  return (os.length ? Math.max(...os) : 0) + 1;
}

/** 이 종류를 쓰는 메모 수(삭제한 메모는 뺌) — 더한 종류를 지울 수 있는지 볼 때 */
export function noteKindUse(data, kind) {
  return Object.values((data && data.notes) || {}).filter((n) => n && !n.deleted && n.kind === kind).length;
}

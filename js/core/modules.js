// 쓰는 기능 고르기 (순수 함수). 기획안 docs/CUSTOMIZATION-CONCEPT.md, 앱 1.18.0.
// - settings.modules = { project, recurring, note, report } — false면 끈 것. 없으면 모두 켬
// - settings.noteKinds = { meeting|training|etc: { label, hidden } } — 메모 종류의 화면 이름·숨김.
//   저장 값(meeting·training·etc)은 그대로 둔다: schema.js가 이 세 값만 받으므로 새 값을 만들면 업데이트 전 앱이 기록을 거부한다(17.4).
// 끈 기능의 기록은 지우지 않고 숨기기만 한다. 주간 업무(adhoc)는 끌 수 없다.

export const MODULES = ["project", "recurring", "note", "report"];
export const MODULE_LABEL = { project: "프로젝트", recurring: "반복 업무", note: "메모", report: "보고서" };
export const NOTE_KIND_IDS = ["meeting", "training", "etc"];
export const NOTE_KIND_DEFAULT = { meeting: "회의", training: "연수", etc: "기타" };
export const NOTE_KIND_MAX = 10; // 종류 이름 글자 수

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

/** 고를 수 있는(숨기지 않은) 종류: [{ value, label }]. 모두 숨겨져 있으면 첫 종류 하나를 살린다 */
export function noteKinds(dataOrSettings) {
  const nk = settingsOf(dataOrSettings).noteKinds || {};
  const shown = NOTE_KIND_IDS.filter((k) => !(nk[k] && nk[k].hidden));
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
    && noteKinds(dataOrSettings).length === NOTE_KIND_IDS.length;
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

/** settings.noteKinds를 바로잡아 돌려준다(이름 앞뒤 공백·길이, 적어도 하나는 보이게). 기본과 같으면 undefined */
export function normalizeNoteKinds(nk) {
  const out = {};
  for (const k of NOTE_KIND_IDS) {
    const src = nk && nk[k] ? nk[k] : {};
    const label = typeof src.label === "string" ? src.label.trim().slice(0, NOTE_KIND_MAX) : "";
    out[k] = { label: label || NOTE_KIND_DEFAULT[k], hidden: !!src.hidden };
  }
  if (NOTE_KIND_IDS.every((k) => out[k].hidden)) out[NOTE_KIND_IDS[0]].hidden = false;
  const same = NOTE_KIND_IDS.every((k) => out[k].label === NOTE_KIND_DEFAULT[k] && !out[k].hidden);
  return same ? undefined : out;
}

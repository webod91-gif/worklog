// 메모 종류 더하기 (1.21.0) — 사용자가 종류를 더하고 지운다. 저장 값 k_xxxx, schemaVersion 4
import { test } from "node:test";
import assert from "node:assert/strict";
import * as M from "../js/core/modules.js";
import * as A from "../js/core/actions.js";
import { emptyData, migrate, validateBackup, CURRENT_SCHEMA_VERSION, NewerSchemaError } from "../js/core/schema.js";
import { mergeData } from "../js/core/merge.js";
import { buildReport } from "../js/core/report.js";
import { autoNoteTitle } from "../js/core/notes.js";

const T0 = "2026-12-23T01:00:00.000Z";
const W = "2026-12-21";
const ctx = (over = {}) => ({ now: T0, weekId: W, today: "2026-12-23", ...over });

function withKinds(nk) {
  const d = emptyData(T0);
  d.weeks = [W];
  A.setNoteKinds(d.settings, nk, ctx());
  return d;
}
const BASE = { meeting: { label: "회의" }, training: { label: "연수" }, etc: { label: "기타" } };

test("기록 형식 4: 3에서 올라오고, 더 높은 번호는 거부한다", () => {
  assert.equal(CURRENT_SCHEMA_VERSION, 4);
  assert.equal(migrate({ schemaVersion: 3, weekLog: {} }).schemaVersion, 4);
  assert.throws(() => migrate({ schemaVersion: 5 }), NewerSchemaError);
});

test("종류 값: 기본 세 개와 k_ + 영숫자 4~12자만", () => {
  for (const k of ["meeting", "training", "etc", "k_ab12", "k_abcdef123456"]) assert.equal(M.isNoteKindValue(k), true, k);
  for (const k of ["k_", "k_AB12", "k_ab", "x_ab12", "__proto__", "", null, "k_ab12-x"]) assert.equal(M.isNoteKindValue(k), false, String(k));
  assert.match(M.newNoteKindId([]), /^k_[a-z0-9]{6}$/);
  let i = 0; const seq = [0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0];
  assert.equal(M.newNoteKindId(["k_aaaaaa"], () => seq[i++ % seq.length]), "k_saaaaa"); // 겹치면 다시 만든다
});

test("더한 종류: 넣은 순서로 기본 뒤에 붙고, 고르기 목록·섹션 이름·자동 제목에 나온다", () => {
  const d = withKinds({ ...BASE, k_aaaa: { label: "보고" }, k_bbbb: { label: "면담" } });
  assert.deepEqual(M.noteKindIds(d), ["meeting", "training", "etc", "k_aaaa", "k_bbbb"]);
  assert.deepEqual(M.noteKinds(d).map((k) => k.label), ["회의", "연수", "기타", "보고", "면담"]);
  assert.equal(M.noteSectionName(d), "메모"); // 기본에서 바뀜
  assert.equal(M.noteKindsDefault(d), false);
  const n = A.createNote(d, { date: "2026-12-22", kind: "k_bbbb", title: "", body: "" }, ctx({ id: "n1" }));
  assert.equal(autoNoteTitle(n, d.settings), "12/22(화) 면담");
});

test("순서는 order로: 객체 키 순서가 바뀌어도(정렬된 JSON 등) 더한 순서를 지킨다", () => {
  const nk = { ...BASE, k_zzzz: { label: "먼저", order: 1 }, k_aaaa: { label: "나중", order: 2 } };
  const sorted = Object.fromEntries(Object.entries(nk).sort(([a], [b]) => (a < b ? -1 : 1)));
  assert.deepEqual(M.noteKinds({ noteKinds: sorted }).slice(3).map((k) => k.label), ["먼저", "나중"]);
  assert.equal(M.nextNoteKindOrder(nk), 3);
  assert.equal(M.nextNoteKindOrder(BASE), 1);
  assert.deepEqual(Object.keys(M.normalizeNoteKinds(sorted)).slice(3), ["k_zzzz", "k_aaaa"]);
});

test("바로잡기: 이름 빈 더한 종류는 버리고, 8개를 넘으면 자르고, 잘못된 키는 무시한다", () => {
  const nk = { ...BASE, k_aaaa: { label: "  " }, bad: { label: "x" } };
  for (let i = 0; i < 7; i++) nk["k_c" + "abcdefg"[i].repeat(3)] = { label: "종류" + i };
  const out = M.normalizeNoteKinds(nk);
  assert.equal(Object.keys(out).length, M.NOTE_KIND_LIMIT);
  assert.ok(!("k_aaaa" in out) && !("bad" in out));
  assert.equal(out.k_caaa.label, "종류0");
  // 기본 셋을 모두 끄고 더한 종류만 켜 두는 것도 된다
  const only = M.normalizeNoteKinds({ meeting: { hidden: true }, training: { hidden: true }, etc: { hidden: true }, k_aaaa: { label: "할 일" } });
  assert.equal(only.meeting.hidden, true);
  assert.deepEqual(M.noteKinds({ noteKinds: only }).map((k) => k.value), ["k_aaaa"]);
  assert.equal(M.noteKindsShown({ noteKinds: only }), false); // 하나만 → 자유 메모
});

test("쓰는 메모 수: 지울 수 있는지 판단(삭제한 메모는 세지 않음)", () => {
  const d = withKinds({ ...BASE, k_aaaa: { label: "보고" } });
  A.createNote(d, { date: "2026-12-22", kind: "k_aaaa" }, ctx({ id: "n1" }));
  A.createNote(d, { date: "2026-12-22", kind: "k_aaaa" }, ctx({ id: "n2" }));
  d.notes.n2.deleted = true;
  assert.equal(M.noteKindUse(d, "k_aaaa"), 1);
  assert.equal(M.noteKindUse(d, "meeting"), 0);
});

test("지운 종류로 쓴 메모가 남아도 이름은 '메모'로 보이고 백업 검사를 통과한다", () => {
  const d = withKinds({ ...BASE, k_aaaa: { label: "보고" } });
  A.createNote(d, { date: "2026-12-22", kind: "k_aaaa", title: "주간 보고" }, ctx({ id: "n1" }));
  A.setNoteKinds(d.settings, BASE, ctx()); // 다른 기기에서 종류를 지운 경우
  assert.equal(M.noteKindLabel(d, "k_aaaa"), "메모");
  const back = validateBackup(JSON.parse(JSON.stringify(d)));
  assert.equal(back.notes.n1.kind, "k_aaaa");
});

test("백업 검사: 이상한 종류 값과 종류 설정은 거부한다", () => {
  const d = withKinds({ ...BASE, k_aaaa: { label: "보고" } });
  A.createNote(d, { date: "2026-12-22", kind: "meeting" }, ctx({ id: "n1" }));
  const bad1 = JSON.parse(JSON.stringify(d)); bad1.notes.n1.kind = "k_XX";
  assert.throws(() => validateBackup(bad1), /메모 유형/);
  const bad2 = JSON.parse(JSON.stringify(d)); bad2.settings.noteKinds.evil = { label: "x" };
  assert.throws(() => validateBackup(bad2), /메모 종류/);
});

test("기기 사이 병합: 종류 설정은 나중에 고친 쪽, 형식 번호는 큰 쪽", () => {
  const a = withKinds({ ...BASE, k_aaaa: { label: "보고" } });
  const b = emptyData("2026-12-22T00:00:00.000Z"); b.schemaVersion = 3;
  const m = mergeData(b, a);
  assert.equal(m.schemaVersion, 4);
  assert.equal(m.settings.noteKinds.k_aaaa.label, "보고");
});

test("보고서 회의·연수 목록에 더한 종류 이름이 나온다", () => {
  const d = withKinds({ ...BASE, k_aaaa: { label: "보고" } });
  A.createNote(d, { date: "2026-12-22", kind: "k_aaaa", title: "" }, ctx({ id: "n1" }));
  const txt = buildReport(d, W, { scope: "all", includeNotes: true, today: "2026-12-23" });
  assert.match(txt, /■ 메모\n - 12\/22\(화\) 보고/);
});

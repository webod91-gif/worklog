import { test } from "node:test";
import assert from "node:assert/strict";
import { search, weekLabelShort } from "../js/core/search.js";
import { entryKey } from "../js/core/rules.js";

function sampleData() {
  return {
    tasks: [
      { id: "a1", type: "adhoc", title: "연수 수요조사 회신", department: "인사부",
        status: "done", createdWeek: "2026-09-07", createdAt: "2026-09-08T09:00:00Z",
        doneDate: "2026-09-16", dueDate: "2026-09-16", dueHistory: [] },
      { id: "p1", type: "project", title: "성과관리 체계 구축", status: "active",
        createdWeek: "2026-09-07", createdAt: "2026-09-07T09:00:00Z" },
      { id: "a2", type: "adhoc", title: "한도 자료 작성", department: "여신기획부",
        status: "doing", createdWeek: "2026-08-24", createdAt: "2026-08-24T09:00:00Z",
        doneDate: null, dueDate: "2026-09-30", dueHistory: [] },
    ],
    entries: {
      // p1의 3주 전 코멘트에만 있는 단어
      [entryKey("p1", "2026-08-31")]: { comment: "부서장 면담에서 특이사항 공유" },
      [entryKey("p1", "2026-09-14")]: { progress: "부서 협의 완료", health: "red" },
    },
    notes: {},
  };
}

test("시나리오 12: 이전 주차 코멘트에만 있는 단어 → 해당 업무·주차·필드 스니펫", () => {
  const res = search(sampleData(), { keyword: "특이사항" });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "p1");
  const m = res[0].matches[0];
  assert.equal(m.field, "comment");
  assert.equal(m.fieldLabel, "주차별 코멘트");
  assert.equal(m.weekId, "2026-08-31");
  assert.equal(m.weekLabel, "9월 1주차"); // 목요일(9/3)이 속한 달 기준
  assert.ok(m.snippet.includes("특이사항"));
});

test("시나리오 14: 두 단어 AND — 모두 포함한 업무만", () => {
  const data = sampleData();
  // "연수" AND "회신" → a1만
  let res = search(data, { keyword: "연수 회신" });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "a1");
  // "연수" AND "없는단어" → 없음
  res = search(data, { keyword: "연수 없는단어" });
  assert.equal(res.length, 0);
});

test("시나리오 13: 날짜 기준 완료일 + 이번 달 → 이번 달 완료 업무만", () => {
  const data = sampleData();
  const res = search(data, {
    dateBasis: "done", from: "2026-09-01", to: "2026-09-30", status: "closed",
  });
  // a1만 doneDate 9/16, 완료 상태
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "a1");
});

test("상태 필터: 진행 중(완료·중단 제외)", () => {
  const res = search(sampleData(), { status: "active" });
  const ids = res.map((r) => r.id).sort();
  assert.deepEqual(ids, ["a2", "p1"]); // a1(done) 제외
});

test("추가 조건: 지연 신호 이력 있는 프로젝트만", () => {
  const res = search(sampleData(), { delayedOnly: true });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "p1");
});

test("구분 필터: 주간 업무만", () => {
  const res = search(sampleData(), { kinds: ["adhoc"] });
  assert.deepEqual(res.map((r) => r.id).sort(), ["a1", "a2"]);
});

test("키워드 없이 날짜·구분만으로도 검색", () => {
  const res = search(sampleData(), { kinds: ["project"] });
  assert.equal(res.length, 1);
  assert.equal(res[0].id, "p1");
  assert.deepEqual(res[0].matches, []); // 키워드 없으면 스니펫 없음
});

test("weekLabelShort", () => {
  assert.equal(weekLabelShort("2026-09-14"), "9월 3주차");
});

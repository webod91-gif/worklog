// 프로젝트 이력 (순수 함수). CLAUDE.md 4.1 [이력 보기], 4.5 이력 표시.
import { entryKey } from "./rules.js?v=23";

const live = (e) => (e && !e.deleted ? e : null);
const has = (s) => !!(s && String(s).trim());

/**
 * 프로젝트의 주차별 이력.
 * 반환 {
 *   trend: [{ weekId, health, carried }]   — 등록 주차부터 완료 주차(없으면 마지막 생성 주차)까지 오름차순.
 *                                            신호등이 비면 직전 값을 carried=true로 이어 쓴다.
 *   timeline: [{ weekId, entry, health, carried, notes }] — 기록이나 연결 메모가 있는 주차만, 최신순
 * }
 */
export function projectHistory(data, taskId) {
  const task = (data.tasks || []).find((t) => t.id === taskId);
  if (!task) return { trend: [], timeline: [] };
  const end = task.doneWeek || null;
  const weeks = (data.weeks || []).slice().sort()
    .filter((w) => w >= task.createdWeek && (!end || w <= end));
  const notes = Object.values(data.notes || {})
    .filter((n) => n && !n.deleted && (n.relatedTaskIds || []).includes(taskId));

  const trend = [];
  const timeline = [];
  let last = null;
  for (const w of weeks) {
    const e = live((data.entries || {})[entryKey(taskId, w)]);
    let health = e && e.health ? e.health : null, carried = false;
    if (health) last = health;
    else if (last) { health = last; carried = true; }
    trend.push({ weekId: w, health, carried });
    const wn = notes.filter((n) => n.weekId === w).sort((a, b) => (a.date < b.date ? -1 : 1));
    if ((e && (has(e.progress) || has(e.nextPlan) || has(e.comment) || e.health)) || wn.length) {
      timeline.push({ weekId: w, entry: e, health, carried, notes: wn });
    }
  }
  timeline.reverse();
  return { trend, timeline };
}

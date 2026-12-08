// 주간 스냅샷 보관 규칙 (순수 함수). CLAUDE.md 8.7장.
// 최근 N개(기본 12)만 남기고 오래된 것부터 삭제한다.

export const MAX_SNAPSHOTS = 12;

/** 스냅샷 파일 이름. 예: backup-2026-09-14.json */
export function snapshotName(weekId) {
  return `backup-${weekId}.json`;
}

/** 파일 이름에서 주차 ID 추출. 형식이 아니면 null. */
export function weekIdFromSnapshotName(name) {
  const m = /^backup-(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
  return m ? m[1] : null;
}

/**
 * 보관/삭제 대상 판정. snapshots: weekId 문자열 배열(또는 {weekId} 객체 배열).
 * 최근(주차 ID 큰) 순으로 keep개를 남기고 나머지를 remove로.
 * 반환: { keep: [weekId...], remove: [weekId...] } — 각각 최신순 정렬.
 */
export function pruneSnapshots(snapshots, keep = MAX_SNAPSHOTS) {
  const ids = snapshots
    .map((s) => (typeof s === "string" ? s : s.weekId))
    .filter((w) => typeof w === "string");
  const uniqueSortedDesc = [...new Set(ids)].sort().reverse();
  return {
    keep: uniqueSortedDesc.slice(0, keep),
    remove: uniqueSortedDesc.slice(keep),
  };
}

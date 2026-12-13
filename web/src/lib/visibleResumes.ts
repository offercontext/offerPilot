import type { Resume } from '@/types/resume';

// A resume ID may identify a selection only when exactly one row owns it.
export function visibleResumes(rows: Resume[]) {
  const counts = new Map<number, number>();
  for (const row of rows) {
    if (row) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }
  return rows.filter((row: Resume & { deleted?: boolean; hidden?: boolean; visible?: boolean; removed?: boolean }) =>
    row && Number.isSafeInteger(row.id) && row.id > 0 && counts.get(row.id) === 1
    && row.deleted_at == null && !row.deleted && !row.hidden && row.visible !== false && !row.removed);
}

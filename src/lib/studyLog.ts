import { db } from '../db/db';
import type { Skill } from '../db/types';

// Lưu một lần làm bài có chấm đúng/sai (Reading/Listening) vào lịch sử.
export async function logExercise(
  skill: Skill,
  ref_id: string,
  title: string,
  correct: number,
  total: number,
): Promise<void> {
  await db.exercise_result.add({ skill, ref_id, title, correct, total, created_at: Date.now() });
}

export function todayStr(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

// Cộng dồn tiến độ vào study_log của hôm nay theo từng kỹ năng.
export async function logStudy(skill: Skill, items_done: number, minutes: number): Promise<void> {
  const date = todayStr();
  const existing = await db.study_log.where('[date+skill]').equals([date, skill]).first();
  if (existing?.id != null) {
    await db.study_log.update(existing.id, {
      items_done: existing.items_done + items_done,
      minutes: existing.minutes + minutes,
    });
  } else {
    await db.study_log.add({ date, skill, items_done, minutes });
  }
}

// Tính streak (số ngày liên tiếp có học) tính tới hôm nay.
export async function getStreak(): Promise<number> {
  const logs = await db.study_log.toArray();
  const days = new Set(logs.filter((l) => l.items_done > 0).map((l) => l.date));
  let streak = 0;
  const cursor = new Date();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const key = todayStr(cursor);
    if (days.has(key)) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else if (streak === 0 && key === todayStr()) {
      // chưa học hôm nay vẫn cho phép tính từ hôm qua
      cursor.setDate(cursor.getDate() - 1);
      if (!days.has(todayStr(cursor))) break;
    } else {
      break;
    }
  }
  return streak;
}

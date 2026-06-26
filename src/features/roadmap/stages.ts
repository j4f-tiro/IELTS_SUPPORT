import type { Skill } from '../../db/types';

// Định nghĩa lộ trình tĩnh: band 3.0 → 5.5, chia 5 chặng theo band.
// Mỗi chặng gom nội dung các kỹ năng + vocab theo band tương ứng (xem Roadmap.tsx tính tiến độ).

export interface Stage {
  id: string;
  title: string; // "Chặng 1"
  band: string; // "Band 3.5 → 4"
  name: string; // "Nền tảng"
  goal: string;
  bands: number[]; // band_level của reading/listening/writing/speaking thuộc chặng này
  vocabDecks: string[]; // tiền tố tên deck vocab thuộc chặng (khớp bằng includes)
}

export const SKILLS_IN_STAGE: { skill: Skill; icon: string; label: string; emptyHint: string }[] = [
  { skill: 'vocab', icon: '📚', label: 'Từ vựng', emptyHint: 'Chưa có deck' },
  { skill: 'grammar', icon: '🔤', label: 'Ngữ pháp', emptyHint: 'Chưa có bài' },
  { skill: 'reading', icon: '📖', label: 'Reading', emptyHint: 'Chưa có đề' },
  { skill: 'listening', icon: '🎧', label: 'Listening', emptyHint: 'Chưa có video' },
  { skill: 'writing', icon: '✍️', label: 'Writing', emptyHint: 'Chưa có đề' },
  { skill: 'speaking', icon: '🗣️', label: 'Speaking', emptyHint: 'Chưa có câu' },
];

// ── Lịch học từng ngày ───────────────────────────────────────────────
// Rải nội dung một chặng ra từng ngày: 15 từ mới/ngày, 1 reading + 1 listening/ngày,
// ngữ pháp 1 bài/ngày, writing 3 ngày/lần, speaking 2 ngày/lần. Thuần logic, không API.

export const VOCAB_PER_DAY = 15;

export interface PlanItem {
  skill: Skill;
  icon: string;
  text: string;
  refId?: string; // id của reading/listening/grammar/writing/speaking để mở thẳng đúng mục
}
export interface PlanDay {
  day: number;
  items: PlanItem[];
}

export function buildDailyPlan(c: {
  vocabCount: number;
  readings: { id: string; title?: string }[];
  listenings: { id: string; title?: string; video_id?: string }[];
  grammars: { id: string; title?: string }[];
  writings: { id: string; prompt?: string; task_type?: string }[];
  speakings: { id: string; prompt?: string; part?: number }[];
}): PlanDay[] {
  const vocabDays = Math.ceil(c.vocabCount / VOCAB_PER_DAY);
  const days = Math.max(
    vocabDays,
    c.readings.length,
    c.listenings.length,
    c.grammars.length,
    c.writings.length * 3,
    c.speakings.length * 2,
    1
  );
  const trim = (s: string, n = 56) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const plan: PlanDay[] = [];
  for (let d = 1; d <= days; d++) {
    const items: PlanItem[] = [];
    const vStart = (d - 1) * VOCAB_PER_DAY;
    if (vStart < c.vocabCount) {
      const n = Math.min(VOCAB_PER_DAY, c.vocabCount - vStart);
      items.push({ skill: 'vocab', icon: '📚', text: `${n} từ mới (luỹ kế ${vStart + n}/${c.vocabCount})` });
    }
    const r = c.readings[d - 1];
    if (r) items.push({ skill: 'reading', icon: '📖', text: `Reading: ${trim(r.title ?? 'đề đọc')}`, refId: r.id });
    const l = c.listenings[d - 1];
    if (l) items.push({ skill: 'listening', icon: '🎧', text: `Listening: ${trim(l.title ?? l.video_id ?? 'video')}`, refId: l.id });
    const g = c.grammars[d - 1];
    if (g) items.push({ skill: 'grammar', icon: '🔤', text: `Ngữ pháp: ${trim(g.title ?? 'bài')}`, refId: g.id });
    if (d % 3 === 1) {
      const w = c.writings[(d - 1) / 3];
      if (w) items.push({ skill: 'writing', icon: '✍️', text: `Writing (${w.task_type ?? 'task'}): ${trim(w.prompt ?? 'đề', 48)}`, refId: w.id });
    }
    if (d % 2 === 1) {
      const s = c.speakings[(d - 1) / 2];
      if (s) items.push({ skill: 'speaking', icon: '🗣️', text: `Speaking (Part ${s.part ?? '?'}): ${trim(s.prompt ?? 'câu hỏi', 48)}`, refId: s.id });
    }
    if (items.length) plan.push({ day: d, items });
  }
  return plan;
}

export const STAGES: Stage[] = [
  {
    id: 's0',
    title: 'Chặng 0',
    band: 'Band 3.0 → 3.5',
    name: 'Khởi động',
    goal: 'Người mới bắt đầu: nắm ngữ pháp cơ bản (to be, hiện tại đơn, mạo từ…), tập xây câu và học bộ từ nền tảng.',
    bands: [3, 3.5],
    vocabDecks: ['Band 1-2'],
  },
  {
    id: 's1',
    title: 'Chặng 1',
    band: 'Band 3.5 → 4',
    name: 'Nền tảng',
    goal: 'Làm quen các kỹ năng, xây vốn từ cơ bản và phản xạ nghe – nói câu đơn giản.',
    bands: [4],
    vocabDecks: ['Band 2.5-3'],
  },
  {
    id: 's2',
    title: 'Chặng 2',
    band: 'Band 4 → 4.5',
    name: 'Cơ bản vững',
    goal: 'Viết Task 1 mô tả số liệu, mở rộng từ vựng các chủ đề quen thuộc.',
    bands: [4.5],
    vocabDecks: ['Band 3.5-4'],
  },
  {
    id: 's3',
    title: 'Chặng 3',
    band: 'Band 4.5 → 5',
    name: 'Trung cấp',
    goal: 'Đọc hiểu bài dài, viết Task 2 cơ bản, nói Part 2 mạch lạc hơn.',
    bands: [5],
    vocabDecks: ['Band 4-4.5'],
  },
  {
    id: 's4',
    title: 'Chặng 4',
    band: 'Band 5 → 5.5',
    name: 'Mục tiêu',
    goal: 'Lập luận Part 3, viết quan điểm rõ ràng, dùng từ vựng học thuật.',
    bands: [5.5],
    vocabDecks: ['Band 5-5.5'],
  },
];

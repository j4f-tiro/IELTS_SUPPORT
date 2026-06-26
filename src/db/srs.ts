import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type Grade } from 'ts-fsrs';
import { db } from './db';
import type { ItemType, SrsState } from './types';

// FSRS-6 scheduler. Default params dùng được ngay (tối ưu params để sau — xem ARCHITECTURE.md).
const scheduler = fsrs(generatorParameters({ enable_fuzz: true }));

export { Rating };
export type { Grade };

// Map nút bấm UI → Rating của ts-fsrs.
export const RATING_LABELS: { rating: Grade; label: string; key: string }[] = [
  { rating: Rating.Again, label: 'Again', key: '1' },
  { rating: Rating.Hard, label: 'Hard', key: '2' },
  { rating: Rating.Good, label: 'Good', key: '3' },
  { rating: Rating.Easy, label: 'Easy', key: '4' },
];

// Khóa chính tất định cho một item.
export function stateId(item_type: ItemType, item_id: string): string {
  return `${item_type}:${item_id}`;
}

// Thẻ FSRS rỗng (in-memory, CHƯA lưu DB). Lưu lần đầu khi gọi review().
export function newCard(): Card {
  return createEmptyCard(new Date());
}

// Lấy (hoặc tạo) thẻ SRS cho một item. put idempotent → an toàn khi gọi lặp.
export async function getOrCreateState(item_type: ItemType, item_id: string): Promise<SrsState> {
  const id = stateId(item_type, item_id);
  const existing = await db.srs_state.get(id);
  if (existing) return existing;
  const state: SrsState = { id, item_type, item_id, card: createEmptyCard(new Date()) };
  await db.srs_state.put(state);
  return state;
}

// Áp một rating → cập nhật thẻ trong DB. Trả về thẻ mới.
export async function review(state: SrsState, rating: Grade, now = new Date()): Promise<Card> {
  const result = scheduler.next(state.card, now, rating);
  const card = result.card;
  await db.srs_state.put({ ...state, card });
  return card;
}

// Xem trước lịch của 4 lựa chọn (để hiện "+10m / +1d ..." trên nút).
export function preview(card: Card, now = new Date()) {
  return scheduler.repeat(card, now);
}

// Lấy danh sách item_id tới hạn (due <= now) cho một loại item.
export async function getDueItemIds(item_type: ItemType, now = new Date()): Promise<string[]> {
  const states = await db.srs_state.where('item_type').equals(item_type).toArray();
  return states.filter((s) => new Date(s.card.due) <= now).map((s) => s.item_id);
}

// Nhãn trạng thái thẻ FSRS (ts-fsrs State: 0 New, 1 Learning, 2 Review, 3 Relearning).
export function stateLabel(state: number | undefined): string {
  switch (state) {
    case 1: return 'Đang học';
    case 2: return 'Ôn lại';
    case 3: return 'Học lại';
    default: return 'Mới';
  }
}

// Đếm số thẻ tới hạn hôm nay (gồm cả item chưa từng học = chưa có state).
export async function countDue(item_type: ItemType, totalItems: number, now = new Date()): Promise<number> {
  const states = await db.srs_state.where('item_type').equals(item_type).toArray();
  const dueExisting = states.filter((s) => new Date(s.card.due) <= now).length;
  const newCards = Math.max(0, totalItems - states.length);
  return dueExisting + newCards;
}

// --- Deck-aware helpers ---

export interface DeckCounts {
  newCount: number;      // chưa từng học
  learningCount: number; // đang học (state 1 hoặc 3)
  reviewCount: number;   // tới hạn ôn lại (state 2, due <= now)
}

// Đếm thẻ Mới / Đang học / Ôn lại cho một deck cụ thể.
export async function getDeckCounts(deckVocabIds: string[], now = new Date()): Promise<DeckCounts> {
  const idSet = new Set(deckVocabIds);
  const states = await db.srs_state.where('item_type').equals('vocab').toArray();
  const byItemId = new Map(states.filter((s) => idSet.has(s.item_id)).map((s) => [s.item_id, s]));

  let newCount = 0;
  let learningCount = 0;
  let reviewCount = 0;

  for (const vid of deckVocabIds) {
    const st = byItemId.get(vid);
    if (!st) {
      newCount++;
    } else if (st.card.state === 1 || st.card.state === 3) {
      learningCount++;
    } else if (new Date(st.card.due) <= now) {
      reviewCount++;
    }
  }
  return { newCount, learningCount, reviewCount };
}

// Đếm số thẻ MỚI (lần đầu học) đã review trong ngày hôm nay cho một deck.
// Dùng để giới hạn new_cards_per_day.
export async function getNewCardsStudiedToday(deckVocabIds: string[]): Promise<number> {
  const idSet = new Set(deckVocabIds);
  const states = await db.srs_state.where('item_type').equals('vocab').toArray();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return states.filter((s) => {
    if (!idSet.has(s.item_id)) return false;
    // Thẻ có reps > 0 (đã từng review) và last_review là hôm nay → coi là đã học hôm nay.
    // Thẻ hoàn toàn mới (reps === 0) chưa học → không tính.
    const lr = s.card.last_review;
    if (!lr) return false;
    const reviewDate = new Date(lr);
    return reviewDate >= today && s.card.reps <= 1; // reps=1 → vừa review lần đầu hôm nay
  }).length;
}


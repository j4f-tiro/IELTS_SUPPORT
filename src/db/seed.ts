import { db } from './db';
import type {
  Vocab,
  Reading,
  WritingPrompt,
  SpeakingPrompt,
  Listening,
  DeckSettings,
  GrammarLesson,
} from './types';

const DEFAULT_NEW_PER_DAY = 20;

// Seed theo YÊU CẦU, chia 2 phần để app load tức thì:
//   - seedCore(): các bảng NHỎ (reading/listening/grammar/writing/speaking ~900KB) — gọi lúc khởi động.
//   - ensureVocab(): vocab 4.4MB / 6000+ thẻ — chỉ gọi khi MỞ tab Từ vựng / Lộ trình.
// Mỗi phần guard theo manifest.version (đổi content mới seed lại); seed xong nằm trong IndexedDB
// nên các phiên sau không tải lại.

function signal(phase: 'start' | 'done'): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(`ielts:seed-${phase}`));
}

let _version: string | null | undefined;
async function manifestVersion(): Promise<string | null> {
  if (_version !== undefined) return _version;
  _version = await fetch('/content/manifest.json')
    .then((r) => r.json())
    .then((m) => (m?.version ? String(m.version) : null))
    .catch(() => null);
  return _version;
}
async function alreadySeeded(key: string): Promise<boolean> {
  const ver = await manifestVersion();
  return !!ver && localStorage.getItem(`seed_${key}_v`) === ver;
}
async function markSeeded(key: string): Promise<void> {
  const ver = await manifestVersion();
  if (ver) localStorage.setItem(`seed_${key}_v`, ver);
}

// --- Phần nhỏ: gọi lúc khởi động (nhanh, không chặn render — xem main.tsx) ---
let corePromise: Promise<void> | null = null;
export function seedCore(): Promise<void> {
  if (!corePromise) corePromise = doSeedCore();
  return corePromise;
}
async function doSeedCore(): Promise<void> {
  if ((await alreadySeeded('core')) && (await db.reading.count()) > 0) return;
  const [readingData, writingData, speakingData, listeningData, grammarData] = await Promise.all([
    fetch('/content/reading.json').then((r) => r.json()),
    fetch('/content/writing-prompts.json').then((r) => r.json()),
    fetch('/content/speaking-prompts.json').then((r) => r.json()),
    fetch('/content/listening.json').then((r) => r.json()),
    fetch('/content/grammar.json').then((r) => r.json()).catch(() => []),
  ]);
  await db.transaction('rw', [db.reading, db.writing_prompt, db.speaking_prompt, db.listening, db.grammar], async () => {
    await db.reading.bulkPut(readingData as Reading[]);
    await db.writing_prompt.bulkPut(writingData as WritingPrompt[]);
    await db.speaking_prompt.bulkPut(speakingData as SpeakingPrompt[]);
    if ((listeningData as Listening[]).length) await db.listening.bulkPut(listeningData as Listening[]);
    if ((grammarData as GrammarLesson[]).length) await db.grammar.bulkPut(grammarData as GrammarLesson[]);
  });
  await markSeeded('core');
}

// --- Vocab: gọi theo yêu cầu khi mở Từ vựng / Lộ trình ---
let vocabPromise: Promise<void> | null = null;
export function ensureVocab(): Promise<void> {
  if (!vocabPromise) vocabPromise = doSeedVocab();
  return vocabPromise;
}
async function doSeedVocab(): Promise<void> {
  if ((await alreadySeeded('vocab')) && (await db.vocab.count()) > 0) return;
  signal('start');
  try {
    const vocabData = (await fetch('/content/vocab.json').then((r) => r.json())) as Vocab[];
    await db.transaction('rw', [db.vocab, db.deck_settings], async () => {
      // Clear trước khi seed lại: bulkPut chỉ thêm/ghi đè, không xoá. Khi đổi version (vd bỏ deck cũ),
      // phải clear để các thẻ đã gỡ biến mất. srs_state nằm bảng riêng (khoá theo item_id) nên tiến độ
      // của các thẻ còn lại được giữ nguyên.
      await db.vocab.clear();
      await db.vocab.bulkPut(vocabData);
      const decks = [...new Set(vocabData.map((v) => v.deck || 'General'))];
      const existing = await db.deck_settings.bulkGet(decks);
      const missing: DeckSettings[] = decks
        .filter((_, i) => !existing[i])
        .map((name) => ({ name, new_cards_per_day: DEFAULT_NEW_PER_DAY }));
      if (missing.length) await db.deck_settings.bulkAdd(missing);
    });
    await markSeeded('vocab');
  } finally {
    signal('done');
  }
}

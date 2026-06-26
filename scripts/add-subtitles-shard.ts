import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';
import 'dotenv/config';

/**
 * Xử lý một shard (phần) video để gen phụ đề song song.
 * Mỗi shard ghi vào file riêng → tránh xung đột khi chạy //
 *   npx tsx scripts/add-subtitles-shard.ts <shardIdx> <totalShards> [maxBand]
 * Sau khi tất cả shard xong: npx tsx scripts/merge-subtitle-shards.ts
 */

const SHARD = Number(process.argv[2] ?? 0);
const TOTAL = Number(process.argv[3] ?? 1);
const MAX_BAND = Number(process.argv[4] ?? 99);
const SRC = resolve('content/listening.json');
const OUT = resolve(`content/listening-patch-${SHARD}.json`);
const VOCAB = resolve('content/vocab.json');
const MAX_SENT = 40;
const CHUNK = 12;

interface Line { en: string; ipa?: string; vi?: string }
interface LItem { id: string; transcript: string; band_level?: number; lines?: Line[]; [k: string]: unknown }

function splitSentences(t: string): string[] {
  return t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.split(' ').length >= 3);
}

async function buildIpaMap(): Promise<Map<string, string>> {
  const v = JSON.parse(await readFile(VOCAB, 'utf8')) as { word: string; ipa?: string }[];
  const m = new Map<string, string>();
  for (const x of v) if (x.ipa) m.set(x.word.toLowerCase(), x.ipa.replace(/^\/|\/$/g, ''));
  return m;
}

function ipaLine(sentence: string, map: Map<string, string>): string | undefined {
  const words = sentence.toLowerCase().match(/[a-z']+/g) ?? [];
  let hit = 0;
  const parts = words.map((w) => { const ipa = map.get(w); if (ipa) { hit++; return ipa; } return w; });
  if (hit < words.length * 0.5) return undefined;
  return '/' + parts.join(' ') + '/';
}

const SYS_FULL = 'Bạn xử lý phụ đề tiếng Anh cho người học IELTS. Đầu vào là mảng JSON các câu tiếng Anh. Với MỖI câu, trả về phiên âm IPA (giọng Anh-Anh, đặt trong /…/, cả câu) và bản dịch tiếng Việt tự nhiên ngắn gọn. Trả về DUY NHẤT một mảng JSON cùng độ dài, mỗi phần tử là object {"ipa":"...","vi":"..."} đúng thứ tự câu.';
const SYS_VI = 'Dịch sang tiếng Việt tự nhiên, ngắn gọn. Đầu vào là mảng JSON các câu tiếng Anh. Trả về DUY NHẤT một mảng JSON cùng độ dài, mỗi phần tử là bản dịch tiếng Việt của câu tương ứng.';

async function chunkFull(chunk: string[]): Promise<{ ipa: string; vi: string }[]> {
  const raw = await ask(SYS_FULL, JSON.stringify(chunk), 8000);
  const arr = parseJson<{ ipa: string; vi: string }[]>(raw);
  if (!Array.isArray(arr) || arr.length !== chunk.length) throw new Error('lệch số câu');
  return arr;
}
async function chunkViOnly(chunk: string[]): Promise<{ ipa: string; vi: string }[]> {
  const raw = await ask(SYS_VI, JSON.stringify(chunk), 5000);
  const vi = parseJson<string[]>(raw);
  if (!Array.isArray(vi) || vi.length !== chunk.length) throw new Error('lệch số câu (vi)');
  return vi.map((v) => ({ ipa: '', vi: v }));
}

async function annotate(sentences: string[]): Promise<{ ipa: string; vi: string }[]> {
  const out: { ipa: string; vi: string }[] = [];
  for (let i = 0; i < sentences.length; i += CHUNK) {
    const chunk = sentences.slice(i, i + CHUNK);
    let res: { ipa: string; vi: string }[] | null = null;
    for (let attempt = 0; attempt < 2 && !res; attempt++) {
      try { res = await chunkFull(chunk); } catch { /* thử lại */ }
    }
    if (!res) {
      try { res = await chunkViOnly(chunk); } catch { res = chunk.map(() => ({ ipa: '', vi: '' })); }
    }
    out.push(...res);
  }
  return out;
}

async function main() {
  const ipaMap = await buildIpaMap();
  const items = JSON.parse(await readFile(SRC, 'utf8')) as LItem[];

  const allTargets = items.filter(
    (it) => (it.band_level ?? 99) <= MAX_BAND && it.transcript?.length > 100 && (!it.lines?.length || it.lines.some((l) => !l.vi))
  );
  // Shard: chỉ xử lý video có index % TOTAL === SHARD
  const targets = allTargets.filter((_, i) => i % TOTAL === SHARD);

  console.log(`🔀 Shard ${SHARD}/${TOTAL}: ${targets.length} video (trong tổng ${allTargets.length} còn lại)…\n`);

  // patch = map id → updated item
  const patch: Record<string, LItem> = {};

  let done = 0, fail = 0;
  for (const it of targets) {
    const sents = splitSentences(it.transcript).slice(0, MAX_SENT);
    if (!sents.length) continue;
    process.stdout.write(`• [${SHARD}] ${it.id} (${sents.length} câu) … `);
    try {
      const ann = await annotate(sents);
      patch[it.id] = { ...it, lines: sents.map((en, i) => ({ en, ipa: ann[i].ipa?.trim() || ipaLine(en, ipaMap), vi: ann[i].vi })) };
      done++;
      console.log('✅');
    } catch (e) {
      patch[it.id] = { ...it, lines: sents.map((en) => ({ en, ipa: ipaLine(en, ipaMap) })) };
      fail++;
      console.log('⚠️ chỉ EN+IPA:', e instanceof Error ? e.message : e);
    }
    // Ghi patch sau mỗi video — an toàn nếu crash
    await writeFile(OUT, JSON.stringify(Object.values(patch), null, 2), 'utf8');
  }
  console.log(`\n✅ Shard ${SHARD} xong: ${done} đủ EN+IPA+nghĩa, ${fail} chỉ EN+IPA.`);
}

main().catch((e) => { console.error(`❌ Shard ${SHARD}:`, e); process.exit(1); });

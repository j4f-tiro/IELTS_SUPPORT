import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fetchTranscriptSegments } from './_transcript';
import 'dotenv/config';

/**
 * Thêm field `start` (giây) vào mỗi dòng phụ đề trong content/listening.json.
 * Chạy SAU add-listening-subtitles để có timestamps cho tính năng "phụ đề trôi theo video".
 *   npm run add:timestamps [maxBand]   (mặc định 99 = tất cả)
 *
 * Thuật toán: fetch YouTube transcript segments (có timestamp) → build danh sách từ theo thời gian
 * → với mỗi câu trong lines[], lấy 4 từ đầu → tìm vị trí trong danh sách từ → lấy start time.
 */

const OUT = resolve('content/listening.json');
const MAX_BAND = Number(process.argv[2] ?? 99);

interface SubLine { en: string; ipa?: string; vi?: string; start?: number }
interface LItem {
  id: string;
  video_id?: string;
  band_level?: number;
  lines?: SubLine[];
  [k: string]: unknown;
}

function normWords(s: string): string[] {
  return s.toLowerCase().match(/[a-z']+/g) ?? [];
}

// Lấy start time cho từng câu bằng cách tìm chuỗi từ trong flat word list từ YouTube segments.
function mapTimestamps(lines: SubLine[], segments: { start: number; duration: number; text: string }[]): void {
  // Build flat list {word, start} distributing words evenly across each segment's duration
  interface WordTime { word: string; start: number }
  const wordList: WordTime[] = [];
  for (const seg of segments) {
    const words = normWords(seg.text);
    for (let i = 0; i < words.length; i++) {
      wordList.push({ word: words[i], start: seg.start + (i / Math.max(words.length, 1)) * seg.duration });
    }
  }

  let searchFrom = 0;
  for (const line of lines) {
    if (typeof line.start === 'number') continue; // đã có, bỏ qua
    const query = normWords(line.en).slice(0, 4);
    if (!query.length) continue;

    let found = -1;
    const limit = Math.min(wordList.length, searchFrom + 800); // tìm trong khoảng giới hạn
    for (let i = searchFrom; i < limit; i++) {
      if (wordList[i].word !== query[0]) continue;
      let match = true;
      for (let j = 1; j < query.length; j++) {
        if (!wordList[i + j] || wordList[i + j].word !== query[j]) { match = false; break; }
      }
      if (match) { found = i; break; }
    }

    if (found >= 0) {
      line.start = Math.round(wordList[found].start * 100) / 100;
      searchFrom = found + query.length;
    }
  }
}

async function main() {
  const items = JSON.parse(await readFile(OUT, 'utf8')) as LItem[];
  const targets = items.filter((it) =>
    (it.band_level ?? 99) <= MAX_BAND &&
    it.lines?.length &&
    !it.lines.some((l) => typeof l.start === 'number')
  );
  console.log(`⏱  Thêm timestamp cho ${targets.length} video (band ≤ ${MAX_BAND})…\n`);

  let done = 0, fail = 0;
  for (const it of targets) {
    const videoId = it.video_id ?? it.id.replace(/^l-/, '');
    process.stdout.write(`• ${it.id} … `);
    try {
      const segs = await fetchTranscriptSegments(videoId);
      mapTimestamps(it.lines!, segs);
      const mapped = it.lines!.filter((l) => typeof l.start === 'number').length;
      done++;
      console.log(`✅ (${mapped}/${it.lines!.length} dòng có timestamp)`);
    } catch (e) {
      fail++;
      console.log(`⚠️  ${e instanceof Error ? e.message : e}`);
    }
    await writeFile(OUT, JSON.stringify(items, null, 2), 'utf8');
  }
  console.log(`\n✅ Xong: ${done} OK, ${fail} lỗi.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

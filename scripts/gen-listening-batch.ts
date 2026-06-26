import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';
import { fetchTranscriptRobust } from './_transcript';
import 'dotenv/config';

/**
 * Nạp hàng loạt video Listening THẬT đã được Gemini xác minh (file JSON danh sách video)
 * → lấy transcript (không cần key) → Claude/DeepSeek sinh câu hỏi → gộp content/listening.json.
 *
 * Dùng:
 *   npx tsx scripts/gen-listening-batch.ts <file.json> [band] [maxVideos]
 *   ví dụ: npx tsx scripts/gen-listening-batch.ts "C:/.../final_verified_all.json" 4.5 44
 *
 * File input: mảng [{ video_id, title, duration_sec? }]. Bỏ qua video không lấy được phụ đề.
 */
const OUT = resolve('content/listening.json');
const inFile = process.argv[2];
const band = Number(process.argv[3] ?? 4.5);
const max = Number(process.argv[4] ?? 999);

if (!inFile) { console.error('❌ Thiếu đường dẫn file JSON video. Xem hướng dẫn ở đầu script.'); process.exit(1); }

const QSYS = `Từ transcript một video tiếng Anh, tạo 5-7 câu hỏi nghe hiểu cho người band 4-5. Trả về JSON DUY NHẤT là MẢNG:
{"id":"q1","type":"mcq"|"gap"|"tfng","text":...,"options"?:[...],"answer":...,"explanation": <tiếng Việt>}
answer khớp chính xác option (với mcq/tfng). Câu hỏi bám nội dung transcript.`;

interface VideoIn { video_id: string; title?: string; duration_sec?: number }

async function main() {
  const videos = JSON.parse(await readFile(inFile, 'utf8')) as VideoIn[];
  const existing = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]')) as { id: string; [k: string]: unknown }[];
  const ids = new Set(existing.map((r) => r.id));
  const merged = [...existing];
  let added = 0, skipped = 0;

  for (const v of videos) {
    if (added >= max) break;
    const lid = `l-${v.video_id}`;
    if (ids.has(lid)) { skipped++; continue; }
    process.stdout.write(`• ${v.video_id} ${v.title ?? ''} … `);
    const transcript = await fetchTranscriptRobust(v.video_id);
    if (transcript.length < 200) { console.log('⚠️ không có phụ đề, bỏ qua'); skipped++; continue; }
    try {
      const raw = await ask(QSYS, `Transcript:\n${transcript.slice(0, 6000)}`, 8000);
      const questions = parseJson<unknown[]>(raw);
      merged.push({
        id: lid,
        video_id: v.video_id,
        title: v.title ?? v.video_id,
        source: 'curated',
        transcript,
        questions,
        duration_sec: v.duration_sec,
        band_level: band,
      });
      ids.add(lid); added++;
      console.log(`✅ ${(questions as unknown[]).length} câu`);
    } catch (e) {
      console.log('❌ sinh câu hỏi lỗi:', e instanceof Error ? e.message : e); skipped++;
    }
  }

  await writeFile(OUT, JSON.stringify(merged, null, 2), 'utf8');
  console.log(`\n✅ Thêm ${added} video (band ${band}), bỏ qua ${skipped}. Tổng listening: ${merged.length}.`);
  console.log('→ Đồng bộ: copy content/listening.json + manifest sang public/content và bump version (xem README/hướng dẫn).');
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

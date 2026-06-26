import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

// Sinh thêm prompt Writing (Task 1 + Task 2) vào content/writing-prompts.json.
//   npm run gen:writing -- <count> [band]
const OUT = resolve('content/writing-prompts.json');
const COUNT = Number(process.argv[2] ?? 8);
const BAND_ARG = process.argv[3] ? Number(process.argv[3]) : null;
const TARGET_BANDS = [3, 3.5, 4, 4.5, 5, 5.5];
const CHUNK = 8;

const sys = (b: number) => `Tạo đề IELTS Writing độ khó BAND ${b} (band thấp = chủ đề quen thuộc, từ vựng đơn giản). Trả về JSON DUY NHẤT là MẢNG:
{"id":"w-<slug-doc-nhat>","task_type":"task1"|"task2","band_level":${b},"prompt": string}
Task 1: mô tả biểu đồ/bảng/quy trình/bản đồ (line/bar/pie/table/process/map), nêu số liệu giả định cụ thể, kết bằng "Write at least 150 words."
Task 2: opinion/discussion/advantages-disadvantages/problem-solution, kết bằng "Write at least 250 words."
Trộn Task 1 và Task 2. Chủ đề đa dạng, không trùng nhau.`;

function plan(): { band: number; n: number }[] {
  if (BAND_ARG != null) return [{ band: BAND_ARG, n: COUNT }];
  const per = Math.floor(COUNT / TARGET_BANDS.length);
  let rem = COUNT - per * TARGET_BANDS.length;
  return TARGET_BANDS.map((band) => ({ band, n: per + (rem-- > 0 ? 1 : 0) })).filter((x) => x.n > 0);
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

async function main() {
  const merged = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]')) as { id: string }[];
  let added = 0;
  console.log(`✍️  Mục tiêu thêm ${COUNT} đề Writing${BAND_ARG != null ? ` (band ${BAND_ARG})` : ' (trải đều band)'}…`);

  for (const { band, n } of plan()) {
    let remaining = n;
    while (remaining > 0) {
      const batch = Math.min(CHUNK, remaining);
      console.log(`  • band ${band}: sinh ${batch} đề…`);
      try {
        const raw = await ask(sys(band), `Tạo ${batch} đề MỚI band ${band} (trộn Task 1 và Task 2), chủ đề đa dạng.`, 4000);
        const fresh = parseJson<{ id?: string; task_type?: string; band_level?: number }[]>(raw);
        let got = 0;
        for (const r of fresh) {
          if (!r?.task_type) continue;
          r.id = makeId('w'); r.band_level = band;
          merged.push(r as { id: string }); added++; got++;
        }
        await writeFile(OUT, JSON.stringify(merged, null, 2), 'utf8');
        remaining -= Math.max(got, batch);
        console.log(`    ✓ thêm ${got} (tổng ${merged.length})`);
      } catch (e) {
        console.warn(`    ⚠️ mẻ lỗi, bỏ qua:`, e instanceof Error ? e.message : e);
        remaining -= batch;
      }
    }
  }
  console.log(`✅ Xong: thêm ${added} đề → tổng ${merged.length}.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

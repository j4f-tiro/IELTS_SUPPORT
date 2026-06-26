import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

// Sinh thêm câu hỏi Speaking (Part 1/2/3) vào content/speaking-prompts.json.
//   npm run gen:speaking -- <count> [band]
const OUT = resolve('content/speaking-prompts.json');
const COUNT = Number(process.argv[2] ?? 12);
const BAND_ARG = process.argv[3] ? Number(process.argv[3]) : null;
const TARGET_BANDS = [3, 3.5, 4, 4.5, 5, 5.5];
const CHUNK = 12;

const sys = (b: number) => `Tạo câu hỏi IELTS Speaking độ khó BAND ${b} (band thấp = chủ đề quen thuộc, câu hỏi đơn giản). Trả về JSON DUY NHẤT là MẢNG:
{"id":"s-<slug-doc-nhat>","part":1|2|3,"band_level":${b},"prompt": string}
Part 1: câu hỏi ngắn về bản thân/đời sống.
Part 2: cue card đầy đủ ("Describe ... You should say: ...") kết bằng "You have 1 minute to prepare and should speak for 1-2 minutes."
Part 3: câu hỏi thảo luận trừu tượng hơn.
Trộn đều cả 3 part. Không trùng các câu đã có.`;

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
  console.log(`🗣️  Mục tiêu thêm ${COUNT} câu Speaking${BAND_ARG != null ? ` (band ${BAND_ARG})` : ' (trải đều band)'}…`);

  for (const { band, n } of plan()) {
    let remaining = n;
    while (remaining > 0) {
      const batch = Math.min(CHUNK, remaining);
      console.log(`  • band ${band}: sinh ${batch} câu…`);
      try {
        const raw = await ask(sys(band), `Tạo ${batch} câu hỏi MỚI band ${band}, trộn Part 1/2/3, chủ đề đa dạng.`, 4000);
        const fresh = parseJson<{ id?: string; part?: number; prompt?: string; band_level?: number }[]>(raw);
        let got = 0;
        for (const r of fresh) {
          if (!r?.part || !r?.prompt) continue;
          r.id = makeId('s'); r.band_level = band;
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
  console.log(`✅ Xong: thêm ${added} câu → tổng ${merged.length}.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

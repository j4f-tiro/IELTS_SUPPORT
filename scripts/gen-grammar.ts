import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

// Sinh thêm bài Grammar vào content/grammar.json (giữ bài cũ).
//   npm run gen:grammar -- <count> [band]
// Mỗi "bài" = 1 điểm ngữ pháp: title + explain (tiếng Việt) + 5-8 câu luyện.
const OUT = resolve('content/grammar.json');
const COUNT = Number(process.argv[2] ?? 6);
const BAND_ARG = process.argv[3] ? Number(process.argv[3]) : null;
const TARGET_BANDS = [3, 3.5, 4, 4.5, 5, 5.5];
const CHUNK = 4;

function bandGuide(b: number): string {
  if (b <= 3.5) return 'ngữ pháp nền tảng: to be, thì hiện tại đơn, mạo từ, số nhiều, đại từ';
  if (b <= 4.5) return 'ngữ pháp cơ bản: các thì quá khứ/tương lai, so sánh, giới từ, modal verbs';
  return 'ngữ pháp trung cấp: hiện tại hoàn thành, câu điều kiện, bị động, mệnh đề quan hệ';
}

const sys = (b: number, existingTitles: string[]) => `Tạo bài luyện NGỮ PHÁP tiếng Anh cho người học IELTS ở BAND ${b} (${bandGuide(b)}). Trả về JSON DUY NHẤT là MẢNG các object bài học:
{
  "id": "g-<slug-doc-nhat>",
  "title": string (tên điểm ngữ pháp, có thể kèm tiếng Việt),
  "band": ${b},
  "explain": string (giải thích NGẮN GỌN bằng tiếng Việt, có ví dụ),
  "questions": [ 5-8 câu:
     {"id":"q1","type":"mcq","text":"câu có ___ chỗ trống","options":[3-4 lựa chọn],"answer":"<đúng nguyên văn 1 option>","explanation":"<giải thích tiếng Việt>"}
  ]
}
answer phải khớp CHÍNH XÁC một option. Mỗi bài một điểm ngữ pháp KHÁC nhau, phù hợp band ${b}.
${existingTitles.length > 0 ? `\nCÁC ĐIỂM NGỮ PHÁP ĐÃ CÓ (KHÔNG được lặp lại):\n${existingTitles.map(t => `- ${t}`).join('\n')}` : ''}`;

function plan(): { band: number; n: number }[] {
  if (BAND_ARG != null) return [{ band: BAND_ARG, n: COUNT }];
  const per = Math.floor(COUNT / TARGET_BANDS.length);
  let rem = COUNT - per * TARGET_BANDS.length;
  return TARGET_BANDS.map((band) => ({ band, n: per + (rem-- > 0 ? 1 : 0) })).filter((x) => x.n > 0);
}

async function main() {
  const merged = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]')) as { id: string }[];
  const ids = new Set(merged.map((r) => r.id));
  let added = 0;
  console.log(`📐 Mục tiêu thêm ${COUNT} bài Grammar${BAND_ARG != null ? ` (band ${BAND_ARG})` : ' (trải đều band)'}…`);

  for (const { band, n } of plan()) {
    let remaining = n;
    while (remaining > 0) {
      const batch = Math.min(CHUNK, remaining);
      console.log(`  • band ${band}: sinh ${batch} bài…`);
      try {
        const existingTitles = merged.filter(r => (r as { band?: number }).band === band).map(r => (r as { title?: string }).title ?? r.id);
        const raw = await ask(sys(band, existingTitles), `Tạo ${batch} bài ngữ pháp mới band ${band}, mỗi bài một điểm khác nhau.`, 6000);
        const fresh = parseJson<{ id: string; band?: number }[]>(raw);
        let got = 0;
        for (const r of fresh) if (r?.id && !ids.has(r.id)) { r.band = band; merged.push(r); ids.add(r.id); added++; got++; }
        await writeFile(OUT, JSON.stringify(merged, null, 2), 'utf8');
        remaining -= Math.max(got, batch);
        console.log(`    ✓ thêm ${got} (tổng ${merged.length})`);
      } catch (e) {
        console.warn(`    ⚠️ mẻ lỗi, bỏ qua:`, e instanceof Error ? e.message : e);
        remaining -= batch;
      }
    }
  }
  console.log(`✅ Xong: thêm ${added} bài → tổng ${merged.length}.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

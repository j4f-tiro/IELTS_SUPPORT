import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

// Sinh thêm đề Reading, gộp vào content/reading.json (giữ đề cũ).
//   npm run gen:reading -- <count> [band]
//   - count: tổng số đề muốn thêm (mặc định 5)
//   - band : nếu có → tất cả ở band đó; nếu bỏ trống → trải đều các band đích 3→5.5
// Sinh theo MẺ NHỎ (tránh bị cắt cụt) và GHI SAU MỖI MẺ (an toàn nếu crash).
const OUT = resolve('content/reading.json');
const COUNT = Number(process.argv[2] ?? 5);
const BAND_ARG = process.argv[3] ? Number(process.argv[3]) : null;
const TARGET_BANDS = [3, 3.5, 4, 4.5, 5, 5.5];
const CHUNK = 5; // số passage mỗi lần gọi API

function bandGuide(b: number): string {
  if (b <= 3.5) return 'rất dễ: câu ngắn, từ vựng A1-A2 cơ bản, chủ đề đời thường quen thuộc';
  if (b <= 4.5) return 'dễ: câu đơn/ghép ngắn, từ vựng A2-B1, chủ đề đời sống phổ thông';
  return 'trung bình: đoạn văn mạch lạc, từ vựng B1-B2, có chủ đề khoa học/xã hội nhẹ';
}

const sys = (b: number) => `Bạn tạo đề luyện IELTS Reading ở ĐỘ KHÓ BAND ${b} (${bandGuide(b)}). Trả về JSON DUY NHẤT là MẢNG các object passage. Tiếng Anh cho passage/câu hỏi; giải thích (explanation) bằng tiếng Việt.
Mỗi passage:
{
  "id": "r-<slug-ngan-doc-nhat>",
  "title": string,
  "band_level": ${b},
  "passage": string (${b <= 4 ? '180-250' : '250-350'} từ, 3-4 đoạn),
  "questions": [ 8-12 câu, TRỘN ĐỀU các type (không chỉ dùng 1 type):
     {"id":"q1","type":"tfng","text":...,"options":["True","False","Not Given"],"answer":"True|False|Not Given","explanation":...},
     {"id":"q2","type":"mcq","text":...,"options":[4 lựa chọn],"answer":"<đúng nguyên văn 1 option>","explanation":...},
     {"id":"q3","type":"gap","text":"... ________ ...","answer":"<1-2 từ từ đoạn văn>","explanation":...},
     {"id":"q4","type":"matching_heading","text":"Paragraph A","options":["i. Heading A","ii. Heading B","iii. Heading C","iv. Heading D","v. Heading E"],"answer":"ii. Heading B","explanation":...},
     {"id":"q5","type":"summary","text":"The author argues that ________ is the main driver of change.","options":["technology","economy","population","politics"],"answer":"technology","explanation":...}
  ]
}
QUAN TRỌNG: answer của mcq/tfng/matching_heading/summary phải khớp CHÍNH XÁC một option. gap không có options. MỌI câu phải có explanation tiếng Việt dẫn chứng cụ thể trong bài. Mỗi passage một chủ đề KHÁC nhau. Mỗi passage nên có ÍT NHẤT 1 câu matching_heading và 1 câu summary.`;

// Phân bổ COUNT vào các band (đều nhau nếu không chỉ định band cụ thể).
function plan(): { band: number; n: number }[] {
  if (BAND_ARG != null) return [{ band: BAND_ARG, n: COUNT }];
  const per = Math.floor(COUNT / TARGET_BANDS.length);
  let rem = COUNT - per * TARGET_BANDS.length;
  return TARGET_BANDS.map((band) => ({ band, n: per + (rem-- > 0 ? 1 : 0) })).filter((x) => x.n > 0);
}

// Tạo ID duy nhất bằng timestamp + random để tránh trùng với đề cũ
function makeId(): string {
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function main() {
  const merged = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]')) as { id: string; title?: string; band_level?: number }[];
  const existingTitles = merged.map((r) => r.title ?? '').filter(Boolean);
  let added = 0;
  console.log(`📖 Mục tiêu thêm ${COUNT} đề Reading${BAND_ARG != null ? ` (band ${BAND_ARG})` : ' (trải đều band 3→5.5)'}…`);

  for (const { band, n } of plan()) {
    let remaining = n;
    while (remaining > 0) {
      const batch = Math.min(CHUNK, remaining);
      console.log(`  • band ${band}: sinh ${batch} đề…`);
      const titlesHint = existingTitles.slice(-30).join(', ');
      try {
        const raw = await ask(sys(band), `Tạo ${batch} passage MỚI band ${band}, chủ đề KHÁC HOÀN TOÀN các đề đã có: [${titlesHint}]. Không dùng lại chủ đề tương tự.`, 8000);
        const fresh = parseJson<{ id?: string; title?: string; band_level?: number }[]>(raw);
        let got = 0;
        for (const r of fresh) {
          if (!r?.title) continue;
          // Tự gán ID duy nhất — không dùng ID từ LLM để tránh trùng
          r.id = makeId();
          r.band_level = band;
          merged.push(r as { id: string; band_level: number });
          existingTitles.push(r.title);
          added++;
          got++;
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

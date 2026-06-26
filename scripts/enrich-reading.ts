import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

/**
 * Bổ sung explanation còn thiếu cho các câu Reading.
 * Chỉ gọi API cho passage có câu thiếu → tiết kiệm token.
 *   npm run enrich:reading
 */
const OUT = resolve('content/reading.json');

const SYS = `Bạn nhận một passage IELTS Reading và danh sách các câu hỏi CÒN THIẾU explanation.
Trả về JSON DUY NHẤT là MẢNG (chỉ các câu được yêu cầu):
{"id": string, "explanation": string}
explanation phải:
- Bằng tiếng Việt.
- Trích DẪN CỤM TỪ trong bài làm bằng chứng (dùng dấu ngoặc kép).
- Giải thích TẠI SAO đáp án đúng, và tại sao đáp án sai nếu là mcq/tfng.
- Ngắn gọn (1-3 câu).`;

async function main() {
  const data = JSON.parse(await readFile(OUT, 'utf8')) as {
    id: string; passage: string;
    questions: { id: string; type: string; text: string; options?: string[]; answer: string; explanation?: string }[]
  }[];

  const needWork = data.filter((p) => p.questions.some((q) => !(q.explanation ?? '').trim()));
  console.log(`📖 Enrich Reading: ${needWork.length} passage có câu thiếu explanation…`);

  let enriched = 0;
  for (const passage of needWork) {
    const missing = passage.questions.filter((q) => !(q.explanation ?? '').trim());
    console.log(`  • ${passage.id} — bổ sung ${missing.length} câu…`);
    const qList = missing.map((q) => ({
      id: q.id, type: q.type, text: q.text,
      options: q.options, answer: q.answer,
    }));
    const userMsg = `Passage:\n${passage.passage}\n\nCâu hỏi cần bổ sung explanation:\n${JSON.stringify(qList, null, 1)}`;
    try {
      const raw = await ask(SYS, userMsg, 3000);
      const results = parseJson<{ id: string; explanation: string }[]>(raw);
      for (const r of results) {
        const q = passage.questions.find((q) => q.id === r.id);
        if (q && r.explanation?.trim()) { q.explanation = r.explanation.trim(); enriched++; }
      }
      await writeFile(OUT, JSON.stringify(data, null, 2), 'utf8');
      console.log(`    ✓ bổ sung ${results.length} explanation`);
    } catch (e) {
      console.warn(`    ⚠️ lỗi, bỏ qua:`, e instanceof Error ? e.message : e);
    }
  }
  console.log(`\n✅ Xong: bổ sung ${enriched} explanation.`);
  console.log('   Chạy npm run sync:content để cập nhật lên app.');
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

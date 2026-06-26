import { writeFile, readFile, readdir, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

/**
 * Gen FULL nội dung rich cho kho Oxford 5000 / OPAL bằng DeepSeek (hybrid).
 * - Đọc content/voca-words.json (khung từ) → bỏ từ đã có rich.
 * - Gọi DeepSeek theo lô, VALIDATE chặt (đủ field + câu ví dụ CHỨA từ để cloze/gõ điền chạy).
 * - Lưu DẦN vào content/rich/deepseek-gen.json sau mỗi lô → chạy lại là resume (an toàn nếu ngắt).
 * Sau khi xong: python scripts/gen_voca_audio.py  &&  node scripts/buildVoca.cjs
 *
 * Chạy: npm run gen:voca            (toàn bộ)
 *       npm run gen:voca -- 200     (giới hạn 200 từ để thử)
 */
const RICH_DIR = resolve('content/rich');
const OUT = resolve('content/rich/deepseek-gen.json');
const MASTER = resolve('content/voca-words.json');
const SAMPLE = resolve('content/voca-rich.json');
const LIMIT = Number(process.argv[2] ?? 0) || Infinity;
const BATCH = 12;
const CONCURRENCY = 4;
const MAX_PASSES = 3;

interface MasterWord { id: string; word: string; pos: string[]; cefr: string | null; deck: string }
interface Rich {
  ipa: string; word_class: string; meaning_vi: string; definition_en: string;
  nuance_vi?: string; collocations: string[]; synonyms: string[]; antonyms?: string[];
  word_family: { word: string; pos: string; meaning_vi?: string }[]; example: string;
}

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function exampleHasWord(ex: string, word: string) { return new RegExp(`${escapeRe(word)}[a-z]*`, 'i').test(ex); }

function valid(e: unknown, word: string): e is Rich {
  const r = e as Rich;
  return !!r && typeof r.meaning_vi === 'string' && r.meaning_vi.trim().length > 0
    && typeof r.definition_en === 'string' && r.definition_en.trim().length > 0
    && typeof r.word_class === 'string' && r.word_class.trim().length > 0
    && typeof r.ipa === 'string'
    && Array.isArray(r.collocations) && Array.isArray(r.synonyms) && Array.isArray(r.word_family)
    && typeof r.example === 'string' && exampleHasWord(r.example, word);
}

const SYSTEM = `Bạn là biên soạn viên từ điển IELTS (Anh-Việt). Với MỖI từ tiếng Anh được cho (kèm id, từ loại, mức CEFR), tạo nội dung thẻ học.
Trả về JSON DUY NHẤT: một OBJECT map "id" -> entry. KHÔNG kèm giải thích, KHÔNG markdown.
Mỗi entry có đúng các khoá:
{
  "ipa": "phiên âm IPA Anh-Anh, bọc trong //",
  "word_class": "từ loại bằng TIẾNG VIỆT (danh từ / động từ / tính từ / trạng từ...)",
  "meaning_vi": "nghĩa tiếng Việt ngắn gọn",
  "definition_en": "định nghĩa tiếng Anh ngắn, đơn giản (B1-B2)",
  "nuance_vi": "ghi chú sắc thái/cách dùng/phân biệt từ gần nghĩa hoặc bẫy thường gặp, bằng TIẾNG VIỆT (1-2 câu)",
  "collocations": ["3-4 cụm đi kèm thường gặp, tiếng Anh"],
  "synonyms": ["2-4 từ đồng nghĩa tiếng Anh"],
  "antonyms": ["0-3 từ trái nghĩa tiếng Anh; mảng rỗng nếu không có"],
  "word_family": [{"word":"từ phái sinh","pos":"n|v|adj|adv","meaning_vi":"nghĩa VN"}],
  "example": "MỘT câu ví dụ tiếng Anh tự nhiên, trình độ IELTS, BẮT BUỘC chứa chính từ mục tiêu (có thể ở dạng biến cách)"
}
QUY TẮC: example PHẢI chứa từ mục tiêu. Giữ nội dung chuẩn xác, hợp ngữ cảnh học thuật/đời sống.`;

function prompt(words: MasterWord[]): string {
  const list = words.map((w) => `- id="${w.id}" word="${w.word}" pos=[${w.pos.join(',')}] cefr=${w.cefr ?? 'core'}`).join('\n');
  return `Tạo entry cho ${words.length} từ sau (trả OBJECT map id->entry, đủ tất cả id):\n${list}`;
}

async function loadDone(): Promise<Set<string>> {
  const done = new Set<string>();
  const add = (obj: Record<string, unknown>) => Object.keys(obj).forEach((k) => done.add(k));
  if (existsSync(SAMPLE)) add(JSON.parse(await readFile(SAMPLE, 'utf8')));
  if (existsSync(RICH_DIR)) {
    for (const f of (await readdir(RICH_DIR)).filter((f) => f.endsWith('.json'))) {
      add(JSON.parse(await readFile(resolve(RICH_DIR, f), 'utf8')));
    }
  }
  return done;
}

async function main() {
  if (!existsSync(RICH_DIR)) await mkdir(RICH_DIR, { recursive: true });
  const master = JSON.parse(await readFile(MASTER, 'utf8')) as MasterWord[];
  const out: Record<string, Rich> = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : {};
  const done = await loadDone();

  // Ưu tiên OPAL Academic → Oxford B2 → C1 (hợp band 3.5→5.5)
  const rank = (d: string) => (d.includes('OPAL') ? 0 : d.includes('B2') ? 1 : 2);
  let pending = master
    .filter((w) => !done.has(w.id) && !out[w.id])
    .sort((a, b) => rank(a.deck) - rank(b.deck) || a.word.localeCompare(b.word))
    .slice(0, LIMIT);

  console.log(`Tổng cần gen: ${pending.length} từ (đã có ${done.size}). Model=deepseek-chat, batch=${BATCH}.`);
  let totalAdded = 0;

  for (let pass = 1; pass <= MAX_PASSES && pending.length; pass++) {
    console.log(`\n── Pass ${pass}: ${pending.length} từ ──`);
    const batches: MasterWord[][] = [];
    for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));
    const stillBad: MasterWord[] = [];
    let bi = 0;

    async function worker() {
      while (bi < batches.length) {
        const batch = batches[bi++];
        const n = bi;
        try {
          const raw = await ask(SYSTEM, prompt(batch), 8000);
          const parsed = parseJson<Record<string, unknown>>(raw);
          let ok = 0;
          for (const w of batch) {
            const e = parsed[w.id];
            if (valid(e, w.word)) { out[w.id] = e as Rich; ok++; }
            else stillBad.push(w);
          }
          totalAdded += ok;
          await writeFile(OUT, JSON.stringify(out, null, 0), 'utf8'); // lưu dần (resume-safe)
          console.log(`  [${n}/${batches.length}] +${ok}/${batch.length} (tổng ${totalAdded})`);
        } catch (err) {
          console.warn(`  [${n}/${batches.length}] lỗi lô, để pass sau:`, err instanceof Error ? err.message : err);
          stillBad.push(...batch);
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    pending = stillBad;
  }

  if (pending.length) console.warn(`\n⚠️ Còn ${pending.length} từ chưa gen được (chạy lại lệnh để thử tiếp).`);
  console.log(`\n✅ Đã có ${Object.keys(out).length} entry trong ${OUT}. Bước tiếp: gen audio + buildVoca.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

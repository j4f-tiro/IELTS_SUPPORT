import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';

/**
 * Gen nội dung cho deck OPAL Cụm học thuật (content/voca-phrases.json) bằng DeepSeek.
 * Cụm khác từ đơn: trọng tâm là CHỨC NĂNG + cách dùng + cụm tương đương + ví dụ (chứa cụm để cloze).
 * Lưu dần content/rich/phrases-gen.json (resume-safe). Reuse buildVoca + gen_voca_audio.
 * Chạy: npm run gen:voca:phrases   (hoặc -- 100 để thử)
 */
const OUT = resolve('content/rich/phrases-gen.json');
const MASTER = resolve('content/voca-phrases.json');
const LIMIT = Number(process.argv[2] ?? 0) || Infinity;
const BATCH = 12;
const CONCURRENCY = 4;
const MAX_PASSES = 3;

interface Phrase { id: string; word: string; register: string; function: string; deck: string }
interface Rich {
  word_class: string; meaning_vi: string; definition_en: string; nuance_vi?: string;
  synonyms: string[]; example: string;
}

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function exampleHasPhrase(ex: string, p: string) { return new RegExp(escapeRe(p) + '[a-z]*', 'i').test(ex); }

function valid(e: unknown, phrase: string): e is Rich {
  const r = e as Rich;
  return !!r && typeof r.meaning_vi === 'string' && r.meaning_vi.trim().length > 0
    && typeof r.definition_en === 'string' && r.definition_en.trim().length > 0
    && typeof r.example === 'string' && exampleHasPhrase(r.example, phrase);
}

const SYSTEM = `Bạn là chuyên gia IELTS dạy "academic phrases" (cụm từ học thuật OPAL). Với MỖI cụm (kèm id, chức năng, register nói/viết), tạo thẻ học.
Trả về JSON DUY NHẤT: OBJECT map "id" -> entry. KHÔNG markdown, KHÔNG giải thích thừa.
Mỗi entry đúng các khoá:
{
  "word_class": "luôn để: cụm từ học thuật",
  "meaning_vi": "nghĩa + CHỨC NĂNG của cụm bằng tiếng Việt, ngắn gọn (vd: 'xét về mặt; dùng để nêu khía cạnh')",
  "definition_en": "giải thích ngắn bằng tiếng Anh cụm này dùng để làm gì",
  "nuance_vi": "mẹo dùng trong Writing/Speaking: đặt ở đâu trong câu, register (trang trọng/nói), lỗi hay mắc — bằng tiếng Việt, 1-2 câu",
  "synonyms": ["1-3 cụm tương đương có thể thay thế, tiếng Anh"],
  "example": "MỘT câu tiếng Anh tự nhiên trình độ IELTS, BẮT BUỘC chứa nguyên cụm mục tiêu"
}
QUY TẮC: example PHẢI chứa nguyên văn cụm mục tiêu. Ví dụ phải minh hoạ đúng chức năng của cụm.`;

function prompt(items: Phrase[]): string {
  const list = items.map((p) => `- id="${p.id}" phrase="${p.word}" register=${p.register} function="${p.function}"`).join('\n');
  return `Tạo entry cho ${items.length} cụm sau (trả OBJECT map id->entry, đủ tất cả id):\n${list}`;
}

async function main() {
  const dir = resolve('content/rich');
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
  const master = JSON.parse(await readFile(MASTER, 'utf8')) as Phrase[];
  const out: Record<string, Rich> = existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : {};

  let pending = master.filter((p) => !out[p.id]).slice(0, LIMIT);
  console.log(`Cụm cần gen: ${pending.length}. Model=deepseek-chat, batch=${BATCH}.`);
  let added = 0;

  for (let pass = 1; pass <= MAX_PASSES && pending.length; pass++) {
    console.log(`\n── Pass ${pass}: ${pending.length} cụm ──`);
    const batches: Phrase[][] = [];
    for (let i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));
    const bad: Phrase[] = [];
    let bi = 0;
    async function worker() {
      while (bi < batches.length) {
        const batch = batches[bi++]; const n = bi;
        try {
          const parsed = parseJson<Record<string, unknown>>(await ask(SYSTEM, prompt(batch), 8000));
          let ok = 0;
          for (const p of batch) {
            const e = parsed[p.id];
            if (valid(e, p.word)) { (e as Rich).word_class = 'cụm từ học thuật'; out[p.id] = e as Rich; ok++; }
            else bad.push(p);
          }
          added += ok;
          await writeFile(OUT, JSON.stringify(out, null, 0), 'utf8');
          console.log(`  [${n}/${batches.length}] +${ok}/${batch.length} (tổng ${added})`);
        } catch (err) {
          console.warn(`  [${n}/${batches.length}] lỗi lô:`, err instanceof Error ? err.message : err);
          bad.push(...batch);
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    pending = bad;
  }
  if (pending.length) console.warn(`\n⚠️ Còn ${pending.length} cụm chưa gen được (chạy lại để thử tiếp).`);
  console.log(`\n✅ Đã có ${Object.keys(out).length} cụm trong ${OUT}. Bước tiếp: gen audio + buildVoca.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';
import 'dotenv/config';

/**
 * Pre-gen phụ đề cho Listening: mỗi câu transcript → { en, ipa, vi }.
 *   - ipa: ghép phiên âm từng từ tra từ kho vocab (content/vocab.json) — KHÔNG API.
 *   - vi : dịch tiếng Việt bằng DeepSeek (1 lần/video, ngoài vòng học — đúng CLAUDE.md).
 * Ghi field `lines` vào content/listening.json. Chạy lại an toàn (bỏ video đã có lines).
 *
 * Dùng:  npx tsx scripts/add-listening-subtitles.ts [maxBand]   (mặc định 4 — ưu tiên người mới)
 */
const OUT = resolve('content/listening.json');
const VOCAB = resolve('content/vocab.json');
const MAX_BAND = Number(process.argv[2] ?? 4);
const MAX_SENT = 40; // giới hạn số câu/video để gọn

interface Line {
  en: string;
  ipa?: string;
  vi?: string;
}
interface LItem {
  id: string;
  transcript: string;
  band_level?: number;
  lines?: Line[];
  [k: string]: unknown;
}

function splitSentences(t: string): string[] {
  return t
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(' ').length >= 3);
}

async function buildIpaMap(): Promise<Map<string, string>> {
  const v = JSON.parse(await readFile(VOCAB, 'utf8')) as { word: string; ipa?: string }[];
  const m = new Map<string, string>();
  for (const x of v) {
    if (x.ipa) m.set(x.word.toLowerCase(), x.ipa.replace(/^\/|\/$/g, ''));
  }
  return m;
}

function ipaLine(sentence: string, map: Map<string, string>): string | undefined {
  const words = sentence.toLowerCase().match(/[a-z']+/g) ?? [];
  let hit = 0;
  const parts = words.map((w) => {
    const ipa = map.get(w);
    if (ipa) {
      hit++;
      return ipa;
    }
    return w;
  });
  // chỉ giữ dòng IPA nếu tra được phần lớn từ (tránh dòng nửa nạc nửa mỡ)
  if (hit < words.length * 0.5) return undefined;
  return '/' + parts.join(' ') + '/';
}

const CHUNK = 12; // số câu mỗi lần gọi — nhỏ để output IPA không bị cụt token

const SYS_FULL =
  'Bạn xử lý phụ đề tiếng Anh cho người học IELTS. Đầu vào là mảng JSON các câu tiếng Anh. ' +
  'Với MỖI câu, trả về phiên âm IPA (giọng Anh-Anh, đặt trong /…/, cả câu) và bản dịch tiếng Việt tự nhiên ngắn gọn. ' +
  'Trả về DUY NHẤT một mảng JSON cùng độ dài, mỗi phần tử là object {"ipa":"...","vi":"..."} đúng thứ tự câu.';
const SYS_VI =
  'Dịch sang tiếng Việt tự nhiên, ngắn gọn. Đầu vào là mảng JSON các câu tiếng Anh. ' +
  'Trả về DUY NHẤT một mảng JSON cùng độ dài, mỗi phần tử là bản dịch tiếng Việt của câu tương ứng.';

async function chunkFull(chunk: string[]): Promise<{ ipa: string; vi: string }[]> {
  // max_tokens lớn vì deepseek-v4-pro là model reasoning (ngốn token suy nghĩ trước khi trả content).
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

// Mỗi chunk: thử IPA+VI (2 lần) → fallback chỉ dịch VI → fallback rỗng. Không bao giờ vỡ cả video.
async function annotate(sentences: string[]): Promise<{ ipa: string; vi: string }[]> {
  const out: { ipa: string; vi: string }[] = [];
  for (let i = 0; i < sentences.length; i += CHUNK) {
    const chunk = sentences.slice(i, i + CHUNK);
    let res: { ipa: string; vi: string }[] | null = null;
    for (let attempt = 0; attempt < 2 && !res; attempt++) {
      try {
        res = await chunkFull(chunk);
      } catch {
        /* thử lại */
      }
    }
    if (!res) {
      try {
        res = await chunkViOnly(chunk);
      } catch {
        res = chunk.map(() => ({ ipa: '', vi: '' }));
      }
    }
    out.push(...res);
  }
  return out;
}

async function main() {
  const ipaMap = await buildIpaMap();
  const items = JSON.parse(await readFile(OUT, 'utf8')) as LItem[];
  // Regen nếu chưa có lines HOẶC lines cũ thiếu nghĩa VN (bản partial lỗi trước).
  const targets = items.filter(
    (it) =>
      (it.band_level ?? 99) <= MAX_BAND &&
      it.transcript?.length > 100 &&
      (!it.lines?.length || it.lines.some((l) => !l.vi))
  );
  console.log(`📝 Pre-gen phụ đề cho ${targets.length} video (band ≤ ${MAX_BAND})…\n`);

  let done = 0,
    fail = 0;
  for (const it of targets) {
    const sents = splitSentences(it.transcript).slice(0, MAX_SENT);
    if (!sents.length) continue;
    process.stdout.write(`• ${it.id} (${sents.length} câu) … `);
    try {
      const ann = await annotate(sents);
      it.lines = sents.map((en, i) => ({
        en,
        ipa: ann[i].ipa?.trim() || ipaLine(en, ipaMap),
        vi: ann[i].vi,
      }));
      done++;
      console.log('✅');
    } catch (e) {
      // vẫn ghi phụ đề có IPA (không nghĩa) để ít nhất đọc được
      it.lines = sents.map((en) => ({ en, ipa: ipaLine(en, ipaMap) }));
      fail++;
      console.log('⚠️ dịch lỗi, giữ EN+IPA:', e instanceof Error ? e.message : e);
    }
    await writeFile(OUT, JSON.stringify(items, null, 2), 'utf8'); // ghi dần, an toàn khi dừng giữa chừng
  }
  console.log(`\n✅ Xong: ${done} video đủ EN+IPA+nghĩa, ${fail} video chỉ EN+IPA.`);
}

main().catch((e) => {
  console.error('❌', e);
  process.exit(1);
});

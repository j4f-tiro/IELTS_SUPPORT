import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

/**
 * Tải ảnh minh hoạ cho từng thẻ vocab bằng cách scrape kết quả ảnh đầu của Bing.
 * - Đọc content/voca-words.json (+ voca-phrases.json nếu có) → với mỗi từ chưa có ảnh,
 *   lấy ảnh kết quả đầu tiên tải về được, lưu public/vocab-img/<id>.jpg.
 * - RESUME-safe: file đã tồn tại thì bỏ qua → chạy lại là tiếp tục (an toàn nếu ngắt).
 * - Sau khi xong: node scripts/buildVoca.cjs  (build tự gắn image_url cho file đã có).
 *
 * Vì sao Bing scrape: search engine hiểu ngữ cảnh nên cả từ trừu tượng (accuracy, adequate)
 * vẫn ra ảnh sát nghĩa hơn API photo. Chỉ phục vụ học cá nhân local (xem CLAUDE.md).
 *
 * Chạy: npm run gen:voca:images           (toàn bộ, resume)
 *       npm run gen:voca:images -- 50      (giới hạn 50 từ để thử)
 */
const MASTER = resolve('content/voca-words.json');
const PHRASES = resolve('content/voca-phrases.json');
const RICH_FILE = resolve('content/voca-rich.json');
const RICH_DIR = resolve('content/rich');
const OUT_DIR = resolve('public/vocab-img');
const CONC_FILE = resolve('scripts/data/concreteness.txt');
const ARGS = process.argv.slice(2);
const LIMIT = Number(ARGS.find((a) => /^\d+$/.test(a)) ?? 0) || Infinity;
// Lọc theo điểm "concreteness" Brysbaert (1–5): chỉ tải ảnh cho từ CỤ THỂ → tránh ảnh sai nghĩa.
// Chỉnh ngưỡng: truyền 't=4.2'. Từ KHÔNG có trong bộ dữ liệu → bỏ qua (không chắc cụ thể).
const THRESHOLD = Number(ARGS.find((a) => /^t=/.test(a))?.slice(2) ?? 0) || 4.0;
// --prune: xoá ảnh đã tải của các từ KHÔNG còn trong pool cụ thể (dọn ảnh trừu tượng tải nhầm trước đó).
const PRUNE = ARGS.includes('--prune');
const CONCURRENCY = 5;
const DELAY_MS = 250; // lịch sự với Bing, tránh bị chặn

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface MasterWord { id: string; word: string; pos?: string[] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function decodeEntities(s: string) {
  return s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
}

/** Lấy danh sách URL ảnh ứng viên từ trang kết quả Bing Images (chỉ ảnh photo). */
async function bingImageUrls(query: string): Promise<string[]> {
  // qft=+filterui:photo-photo → loại logo/clipart/ảnh chữ, chỉ giữ ảnh thật → sát nghĩa hơn.
  const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&qft=+filterui:photo-photo&form=HDRSC2&first=1`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
  if (!res.ok) return [];
  const html = await res.text();
  const urls: string[] = [];
  // Mỗi kết quả nằm trong <a class="iusc" ... m="{...&quot;murl&quot;:&quot;<media url>&quot;...}">
  const re = /class="iusc"[^>]*\sm="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const meta = JSON.parse(decodeEntities(m[1])) as { murl?: string };
      if (meta.murl) urls.push(meta.murl);
    } catch { /* bỏ qua entry hỏng */ }
  }
  return urls;
}

/** Thử tải lần lượt từng URL tới khi được 1 ảnh hợp lệ; trả về Buffer hoặc null. */
async function downloadFirstOk(urls: string[]): Promise<Buffer | null> {
  for (const u of urls.slice(0, 6)) {
    try {
      const res = await fetch(u, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bing.com/' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const ct = res.headers.get('content-type') || '';
      if (!ct.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024 || buf.length > 6 * 1024 * 1024) continue; // bỏ ảnh lỗi / quá nặng
      return buf;
    } catch { /* thử URL kế */ }
  }
  return null;
}

/** Gộp toàn bộ nội dung rich (voca-rich.json + rich/*.json) như buildVoca để lấy nghĩa. */
async function loadRich(): Promise<Record<string, { definition_en?: string; word_class?: string }>> {
  const rich: Record<string, { definition_en?: string; word_class?: string }> = {};
  if (existsSync(RICH_FILE)) Object.assign(rich, JSON.parse(await readFile(RICH_FILE, 'utf8')));
  if (existsSync(RICH_DIR)) {
    const { readdir } = await import('node:fs/promises');
    for (const f of (await readdir(RICH_DIR)).filter((f) => f.endsWith('.json')).sort()) {
      Object.assign(rich, JSON.parse(await readFile(join(RICH_DIR, f), 'utf8')));
    }
  }
  return rich;
}

/** Nạp bảng concreteness Brysbaert: word(lowercase) → điểm Conc.M (1–5). */
async function loadConcreteness(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!existsSync(CONC_FILE)) throw new Error(`Thiếu ${CONC_FILE}. Tải bộ Brysbaert trước.`);
  const lines = (await readFile(CONC_FILE, 'utf8')).split('\n');
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split('\t');
    if (c.length < 3) continue;
    const score = Number(c[2]);          // cột Conc.M
    if (!Number.isNaN(score)) map.set(c[0].toLowerCase().trim(), score);
  }
  return map;
}

/** Dựng query Bing: từ + vài từ khoá từ định nghĩa tiếng Anh → neo ngữ cảnh, tránh ảnh rác. */
const STOP = new Set('a an the to of for or and in on at by with as that this is are be being someone something not no'.split(' '));
function buildQuery(word: string, def?: string): string {
  if (!def) return word;
  const keywords = def.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && w !== word.toLowerCase())
    .slice(0, 5);
  return keywords.length ? `${word} ${keywords.join(' ')}` : word;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const master: MasterWord[] = JSON.parse(await readFile(MASTER, 'utf8'));
  if (existsSync(PHRASES)) master.push(...JSON.parse(await readFile(PHRASES, 'utf8')));
  const rich = await loadRich();
  const conc = await loadConcreteness();

  // Lọc CỤ THỂ: điểm concreteness ≥ ngưỡng. Từ không có trong bộ dữ liệu → loại (không chắc cụ thể).
  const concOf = (w: MasterWord) => conc.get(w.word.toLowerCase().trim());
  const isConcrete = (w: MasterWord) => (concOf(w) ?? 0) >= THRESHOLD;
  const pool = master.filter(isConcrete);
  console.log(`Lọc concreteness ≥ ${THRESHOLD} → ${pool.length}/${master.length} từ cụ thể`);

  // --prune: xoá ảnh đã tải của từ KHÔNG còn cụ thể (dọn ảnh trừu tượng tải nhầm đợt trước).
  if (PRUNE) {
    const keep = new Set(pool.map((w) => `${w.id}.jpg`));
    const { readdir, unlink } = await import('node:fs/promises');
    let pruned = 0;
    for (const f of await readdir(OUT_DIR)) {
      if (f.endsWith('.jpg') && !keep.has(f)) { await unlink(join(OUT_DIR, f)); pruned++; }
    }
    console.log(`Prune: xoá ${pruned} ảnh từ không/không-còn cụ thể.`);
  }

  // Chỉ lấy từ chưa có ảnh
  const missing = pool.filter((w) => !existsSync(join(OUT_DIR, `${w.id}.jpg`)));
  const todo = missing.slice(0, LIMIT);
  console.log(`Trong pool: đã có ${pool.length - missing.length} · còn thiếu ${missing.length}` +
    (LIMIT < Infinity ? ` · tải lần này ${todo.length}` : ''));

  let ok = 0, fail = 0, done = 0;
  const failed: string[] = [];

  // Worker pool đơn giản
  async function worker() {
    while (todo.length) {
      const w = todo.shift();
      if (!w) break;
      try {
        const query = buildQuery(w.word, rich[w.id]?.definition_en);
        const urls = await bingImageUrls(query);
        const buf = urls.length ? await downloadFirstOk(urls) : null;
        if (buf) { await writeFile(join(OUT_DIR, `${w.id}.jpg`), buf); ok++; }
        else { fail++; failed.push(w.word); }
      } catch { fail++; failed.push(w.word); }
      done++;
      if (done % 25 === 0) console.log(`  ...${done}/${todo.length + done} (ok=${ok} fail=${fail})`);
      await sleep(DELAY_MS);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  console.log(`\nXong: tải được ${ok}, thất bại ${fail}.`);
  if (failed.length) console.log(`Không có ảnh: ${failed.slice(0, 40).join(', ')}${failed.length > 40 ? ' …' : ''}`);
  console.log(`→ Tiếp theo: node scripts/buildVoca.cjs để gắn image_url.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

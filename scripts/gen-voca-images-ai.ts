import { writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { ask, parseJson } from './_ai';

/**
 * Sinh ảnh minh hoạ cho từ TRỪU TƯỢNG (không có ảnh photo sát nghĩa).
 * Luồng: nghĩa từ → [DeepSeek] dựng prompt CẢNH CỤ THỂ → [Pollinations free, no key] sinh ảnh → tải local.
 * - Pool = từ KHÔNG cụ thể (concreteness < ngưỡng / không có trong bộ Brysbaert) & đã có nội dung rich & chưa có ảnh.
 * - Lưu public/vocab-img/<id>.jpg, resume-safe. Sau đó: node scripts/buildVoca.cjs
 *
 * Chạy thử: npm run gen:voca:images:ai -- 10     (10 từ để duyệt chất lượng)
 *      full: npm run gen:voca:images:ai
 */
const MASTER = resolve('content/voca-words.json');
const RICH_FILE = resolve('content/voca-rich.json');
const RICH_DIR = resolve('content/rich');
const OUT_DIR = resolve('public/vocab-img');
const CONC_FILE = resolve('scripts/data/concreteness.txt');
const ARGS = process.argv.slice(2);
const LIMIT = Number(ARGS.find((a) => /^\d+$/.test(a)) ?? 0) || Infinity;
const THRESHOLD = Number(ARGS.find((a) => /^t=/.test(a))?.slice(2) ?? 0) || 4.0;
// batch=N: số từ mỗi lần gọi DeepSeek. Lô nhỏ → model ít bỏ sót id (dùng để dọn nốt vài từ cứng đầu).
const BATCH = Number(ARGS.find((a) => /^batch=/.test(a))?.slice(6) ?? 0) || 10;
// --local: gọi SD server local (GPU) thay Pollinations. Nhanh hơn ~20x, không rate-limit.
const USE_LOCAL = ARGS.includes('--local');
const LOCAL_SD_URL = 'http://localhost:7861/generate';
const IMG_CONCURRENCY = USE_LOCAL ? 2 : 1;  // local có thể pipeline 2 request (server serialize)
const REQ_GAP_MS = USE_LOCAL ? 0 : 800;
const MODEL = ARGS.find((a) => /^model=/.test(a))?.slice(6) || 'turbo';
const HARD_TIMEOUT_MS = USE_LOCAL ? 60000 : 30000;
// part=N/M → chia pool thành M phần, instance này xử lý phần thứ N (1-indexed).
const PART = ARGS.find((a) => /^\d+\/\d+$/.test(a));
const [PART_IDX, PART_TOTAL] = PART ? PART.split('/').map(Number) : [1, 1];

interface MasterWord { id: string; word: string }
interface Rich { meaning_vi?: string; definition_en?: string; example?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function loadRich(): Promise<Record<string, Rich>> {
  const rich: Record<string, Rich> = {};
  if (existsSync(RICH_FILE)) Object.assign(rich, JSON.parse(await readFile(RICH_FILE, 'utf8')));
  if (existsSync(RICH_DIR))
    for (const f of (await readdir(RICH_DIR)).filter((f) => f.endsWith('.json')).sort())
      Object.assign(rich, JSON.parse(await readFile(join(RICH_DIR, f), 'utf8')));
  return rich;
}

async function loadConcreteness(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const lines = (await readFile(CONC_FILE, 'utf8')).split('\n');
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split('\t');
    if (c.length >= 3 && !Number.isNaN(Number(c[2]))) map.set(c[0].toLowerCase().trim(), Number(c[2]));
  }
  return map;
}

const SYS = `You are a prompt engineer for a Stable Diffusion image model. Turn an abstract English word into ONE detailed, photographable scene that visually illustrates its meaning — a vivid memory hook for a language learner.
Rules:
- Describe ONE literal physical scene: a clear main subject (person/object) doing a clear action, in a specific setting. NO abstract nouns, NO multiple unrelated scenes.
- Be RICH and SPECIFIC: name the subject's appearance, the action, the location, the time of day, and the lighting/mood. Add photographic detail (camera angle, depth of field).
- 30–45 words, dense visual detail (the model truncates beyond ~50 words, so no filler).
- Photorealistic documentary photo. NO text/words/letters/numbers/logos in the image.
- Output ONLY a JSON array: [{"id":"...","prompt":"..."}] — same ids, same order.`;

// Gắn cuối mỗi prompt để đẩy chất lượng/độ nét (booster chuẩn cho SD 1.5).
const QUALITY_SUFFIX =
  ', photorealistic, highly detailed, sharp focus, natural soft lighting, professional photography, 35mm photograph, shallow depth of field, 8k';
// Tránh lỗi mờ/méo/biến dạng phổ biến của SD 1.5.
const NEGATIVE_PROMPT =
  'blurry, low quality, low resolution, deformed, distorted, disfigured, bad anatomy, extra limbs, extra fingers, mutated hands, malformed, watermark, text, words, letters, signature, cartoon, anime, illustration, painting, sketch, jpeg artifacts, oversaturated, grainy, ugly';

/** Gọi DeepSeek dựng prompt cảnh cho 1 lô từ. Retry để rớt mạng tạm thời không "thổi bay" cả lô. */
async function scenePrompts(batch: { id: string; word: string; r: Rich }[]): Promise<Record<string, string>> {
  const user = JSON.stringify(
    batch.map((b) => ({ id: b.id, word: b.word, meaning: b.r.definition_en || b.r.meaning_vi, example: b.r.example })),
  );
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(3000 * attempt); // 0, 3s, 6s, 9s
    try {
      const raw = await ask(SYS, user, 4000);
      const arr = parseJson<{ id: string; prompt: string }[]>(raw);
      const map: Record<string, string> = {};
      for (const x of arr) if (x?.id && x?.prompt) map[x.id] = x.prompt;
      if (Object.keys(map).length) return map; // có prompt → xong
    } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  return {};
}

/** Hang guard: ép promise reject sau ms dù fetch có treo (stream lửng). */
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('deadline')), ms))]);
}

async function fetchImage(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(HARD_TIMEOUT_MS) });
  if (!res.ok || !(res.headers.get('content-type') || '').startsWith('image/')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > 2048 ? buf : null;
}

/** Sinh ảnh qua Pollinations (free, online). */
async function pollinate(prompt: string): Promise<Buffer | null> {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=512&height=384&nologo=true&seed=7&model=${MODEL}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1500 * attempt);
    try {
      const buf = await withDeadline(fetchImage(url), HARD_TIMEOUT_MS + 2000);
      if (buf) return buf;
    } catch { /* thử lại */ }
  }
  return null;
}

const LOCAL_HEALTH_URL = LOCAL_SD_URL.replace('/generate', '/health');

/** Chờ server sống lại (sau khi watchdog restart, model load ~25s). */
async function waitLocalHealth(maxMs = 60000): Promise<boolean> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(LOCAL_HEALTH_URL, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return true;
    } catch { /* server đang khởi động lại */ }
    await sleep(3000);
  }
  return false;
}

/** Sinh ảnh qua SD server local (GPU, không rate-limit). Kiên nhẫn với restart. */
async function localSD(prompt: string): Promise<Buffer | null> {
  const fullPrompt = prompt + QUALITY_SUFFIX;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(LOCAL_SD_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Không gửi width/height/steps → server tự quyết theo model
        // (SDXL RealVisXL: 768x576 @6 bước; SD1.5: 512x384 @20 bước).
        body: JSON.stringify({
          prompt: fullPrompt,
          negative_prompt: NEGATIVE_PROMPT,
        }),
        signal: AbortSignal.timeout(HARD_TIMEOUT_MS),
      });
      // 500 = server vừa gặp CUDA error & đang tự thoát → chờ watchdog dựng lại.
      if (res.status >= 500) { await waitLocalHealth(); continue; }
      if (!res.ok || !(res.headers.get('content-type') || '').startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 2048 ? buf : null;
    } catch {
      // Connection refused = server đang restart → chờ health rồi thử lại.
      await waitLocalHealth();
    }
  }
  return null;
}

const generateImage = USE_LOCAL ? localSD : pollinate;

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const master: MasterWord[] = JSON.parse(await readFile(MASTER, 'utf8'));
  const rich = await loadRich();
  const conc = await loadConcreteness();

  // Pool: TRỪU TƯỢNG (conc < ngưỡng) + có nội dung rich + chưa có ảnh.
  const pool = master.filter((w) => {
    const score = conc.get(w.word.toLowerCase().trim()) ?? 0;
    return score < THRESHOLD && rich[w.id]?.meaning_vi && !existsSync(join(OUT_DIR, `${w.id}.jpg`));
  });
  // Chia pool theo part=N/M (chạy song song nhiều instance).
  const partSize = Math.ceil(pool.length / PART_TOTAL);
  const partPool = pool.slice((PART_IDX - 1) * partSize, PART_IDX * partSize);
  const todo = partPool.slice(0, LIMIT);
  const partLabel = PART_TOTAL > 1 ? ` [part ${PART_IDX}/${PART_TOTAL}]` : '';
  console.log(`Từ trừu tượng cần ảnh: ${pool.length} · phần này: ${todo.length}${partLabel}`);

  let ok = 0, fail = 0;
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH).map((w) => ({ id: w.id, word: w.word, r: rich[w.id] }));
    let prompts: Record<string, string> = {};
    try { prompts = await scenePrompts(batch); }
    catch (e) { console.warn(`  ⚠️ lô prompt lỗi:`, e instanceof Error ? e.message : e); }

    // Sinh ảnh song song (giới hạn IMG_CONCURRENCY)
    const queue = [...batch];
    async function worker() {
      while (queue.length) {
        const b = queue.shift(); if (!b) break;
        const p = prompts[b.id];
        if (!p) { fail++; console.log(`  ✗ ${b.word} (không có prompt)`); continue; }
        const buf = await generateImage(p);
        if (buf) { await writeFile(join(OUT_DIR, `${b.id}.jpg`), buf); ok++; console.log(`  ✓ ${b.word} → ${p.slice(0, 60)}`); }
        else { fail++; console.log(`  ✗ ${b.word} (gen lỗi)`); }
        await sleep(REQ_GAP_MS);
      }
    }
    await Promise.all(Array.from({ length: IMG_CONCURRENCY }, worker));
  }

  console.log(`\nXong: sinh được ${ok}, thất bại ${fail}.`);
  console.log(`→ Tiếp theo: node scripts/buildVoca.cjs để gắn image_url.`);
}

main().catch((e) => { console.error(e); process.exit(1); });

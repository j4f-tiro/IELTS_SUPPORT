import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Validate → copy content/*.json → public/content/ → bump manifest version.
 * Chạy SAU KHI 5 session gen xong để đề mới lên app.
 *   npm run sync:content
 *
 * Quy trình:
 *   1. Validate mỗi file (JSON hợp lệ, cấu trúc đúng, answer khớp option)
 *   2. Copy sang public/content/
 *   3. Bump manifest.version (timestamp mới) + cập nhật counts
 *   → seed.ts sẽ seed lại IndexedDB (bulkPut = upsert, giữ tiến độ SRS cũ)
 */

const SRC = resolve('content');
const DST = resolve('public/content');

interface Report { file: string; total: number; errors: string[] }

// ── READING ──────────────────────────────────────────────────────────────────
function validateReading(data: unknown[]): string[] {
  const errs: string[] = [];
  data.forEach((p: any, i) => {
    if (!p.id) errs.push(`[${i}] thiếu id`);
    if (!p.passage) errs.push(`[${p.id}] thiếu passage`);
    if (!Array.isArray(p.questions) || !p.questions.length) { errs.push(`[${p.id}] không có questions`); return; }
    p.questions.forEach((q: any, qi: number) => {
      if (!q.answer) errs.push(`[${p.id}].q${qi} thiếu answer`);
      if (['mcq', 'tfng', 'matching_heading', 'summary'].includes(q.type) && Array.isArray(q.options)) {
        if (!q.options.includes(q.answer))
          errs.push(`[${p.id}].q${qi} answer "${q.answer}" không khớp options [${q.options.join('|')}]`);
      }
    });
  });
  return errs;
}

// ── LISTENING ─────────────────────────────────────────────────────────────────
function validateListening(data: unknown[]): string[] {
  const errs: string[] = [];
  data.forEach((l: any, i) => {
    if (!l.id) errs.push(`[${i}] thiếu id`);
    if (!l.video_id) errs.push(`[${l.id}] thiếu video_id`);
    if (!Array.isArray(l.questions) || !l.questions.length) errs.push(`[${l.id}] không có questions`);
  });
  return errs;
}

// ── WRITING ──────────────────────────────────────────────────────────────────
function validateWriting(data: unknown[]): string[] {
  const errs: string[] = [];
  data.forEach((w: any, i) => {
    if (!w.id) errs.push(`[${i}] thiếu id`);
    if (!w.prompt || w.prompt.length < 20) errs.push(`[${w.id}] prompt quá ngắn`);
    if (!['task1', 'task2'].includes(w.task_type)) errs.push(`[${w.id}] task_type lạ: ${w.task_type}`);
  });
  return errs;
}

// ── SPEAKING ─────────────────────────────────────────────────────────────────
function validateSpeaking(data: unknown[]): string[] {
  const errs: string[] = [];
  data.forEach((s: any, i) => {
    if (!s.id) errs.push(`[${i}] thiếu id`);
    if (![1, 2, 3].includes(Number(s.part))) errs.push(`[${s.id}] part lạ: ${s.part}`);
  });
  return errs;
}

// ── GRAMMAR ──────────────────────────────────────────────────────────────────
function validateGrammar(data: unknown[]): string[] {
  const errs: string[] = [];
  data.forEach((g: any, i) => {
    if (!g.id) errs.push(`[${i}] thiếu id`);
    if (!Array.isArray(g.questions) || !g.questions.length) { errs.push(`[${g.id}] không có questions`); return; }
    g.questions.forEach((q: any, qi: number) => {
      if (Array.isArray(q.options) && !q.options.includes(q.answer))
        errs.push(`[${g.id}].q${qi} answer "${q.answer}" không khớp options`);
    });
  });
  return errs;
}

// ── MAIN ─────────────────────────────────────────────────────────────────────
const FILES: { name: string; src: string; validate: (d: unknown[]) => string[] }[] = [
  { name: 'reading.json',        src: 'reading.json',        validate: validateReading },
  { name: 'listening.json',      src: 'listening.json',      validate: validateListening },
  { name: 'writing-prompts.json',src: 'writing-prompts.json',validate: validateWriting },
  { name: 'speaking-prompts.json',src:'speaking-prompts.json',validate: validateSpeaking },
  { name: 'grammar.json',        src: 'grammar.json',        validate: validateGrammar },
  { name: 'vocab.json',          src: 'vocab.json',          validate: () => [] }, // vocab tự quản lý
];

async function main() {
  console.log('🔍 Bước 1: Validate tất cả file content/…\n');
  const reports: Report[] = [];
  const counts: Record<string, number> = {};
  let totalErrors = 0;

  const available = new Set<string>(); // file nào đọc được thì copy
  for (const { name, src, validate } of FILES) {
    const path = resolve(SRC, src);
    let data: unknown[];
    try {
      data = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      console.log(`  ⏭  ${name}: không tìm thấy — bỏ qua (optional)`);
      continue; // không crash, chỉ skip
    }
    available.add(src);
    const errs = validate(data);
    counts[src] = data.length;
    reports.push({ file: name, total: data.length, errors: errs });
    if (errs.length) {
      console.log(`  ⚠️  ${name}: ${data.length} items, ${errs.length} lỗi:`);
      errs.slice(0, 10).forEach((e) => console.log(`      - ${e}`));
      if (errs.length > 10) console.log(`      … và ${errs.length - 10} lỗi nữa`);
      totalErrors += errs.length;
    } else {
      console.log(`  ✅ ${name}: ${data.length} items — OK`);
    }
  }

  if (totalErrors > 0) {
    console.log(`\n⚠️  Tổng ${totalErrors} lỗi. Các item lỗi SẼ VẪN được copy (bulkPut bỏ qua item lỗi ở runtime).`);
    console.log('   Nếu muốn sạch hơn, sửa tay rồi chạy lại sync:content.\n');
  } else {
    console.log('\n✅ Tất cả file hợp lệ.\n');
  }

  // Bước 2: copy (chỉ những file tồn tại)
  console.log('📋 Bước 2: Copy content/ → public/content/…');
  for (const { src } of FILES) {
    if (!available.has(src)) continue;
    await copyFile(resolve(SRC, src), resolve(DST, src));
    console.log(`  ✓ ${src}`);
  }

  // Bước 3: bump manifest
  console.log('\n🔖 Bước 3: Bump manifest version…');
  const newVersion = Date.now();
  const manifest = {
    version: newVersion,
    vocab:    counts['vocab.json']           ?? 0,
    listening:counts['listening.json']       ?? 0,
    reading:  counts['reading.json']         ?? 0,
    writing:  counts['writing-prompts.json'] ?? 0,
    speaking: counts['speaking-prompts.json']?? 0,
    grammar:  counts['grammar.json']         ?? 0,
  };
  const manifestJson = JSON.stringify(manifest);
  await writeFile(resolve(SRC, 'manifest.json'), manifestJson, 'utf8');
  await writeFile(resolve(DST, 'manifest.json'), manifestJson, 'utf8');
  console.log(`  version: ${newVersion}`);
  console.log(`  counts:`, JSON.stringify(manifest).replace(/[{}]/g,'').replace(/"/g,'').replace(/,/g,' |'));

  console.log('\n🎉 sync:content hoàn tất — mở app (npm run dev) để kiểm tra đề mới.');
  console.log('   IndexedDB sẽ seed lại tự động khi phát hiện version mới (bulkPut = upsert, SRS data không mất).');
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

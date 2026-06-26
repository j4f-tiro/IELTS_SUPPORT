import { writeFile, readFile, readdir, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * Merge các file content/listening-patch-N.json vào content/listening.json.
 * Chạy SAU KHI tất cả shard xong:
 *   npx tsx scripts/merge-subtitle-shards.ts
 */

const SRC = resolve('content/listening.json');
const CONTENT_DIR = resolve('content');

async function main() {
  const items = JSON.parse(await readFile(SRC, 'utf8')) as { id: string; lines?: unknown[] }[];
  const byId = new Map(items.map((it) => [it.id, it]));

  // Tìm tất cả patch file
  const files = (await readdir(CONTENT_DIR)).filter((f) => f.startsWith('listening-patch-') && f.endsWith('.json'));
  if (!files.length) { console.log('Không tìm thấy patch file nào.'); return; }

  console.log(`📦 Merge ${files.length} shard vào listening.json…`);

  let merged = 0;
  for (const f of files) {
    const patch = JSON.parse(await readFile(resolve(CONTENT_DIR, f), 'utf8')) as { id: string; lines?: unknown[] }[];
    for (const p of patch) {
      const orig = byId.get(p.id);
      if (orig && p.lines?.length) { Object.assign(orig, p); merged++; }
    }
    console.log(`  ✓ ${f}: ${patch.length} items`);
  }

  await writeFile(SRC, JSON.stringify(items, null, 2), 'utf8');
  console.log(`\n✅ Đã merge ${merged} video → listening.json`);

  // Xoá patch files
  for (const f of files) await unlink(resolve(CONTENT_DIR, f));
  console.log('🗑  Đã xoá patch files.');
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

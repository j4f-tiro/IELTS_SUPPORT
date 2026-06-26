import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ask, parseJson } from './_ai';
import { fetchTranscriptRobust } from './_transcript';
import 'dotenv/config';

/**
 * Pipeline Listening theo ARCHITECTURE.md — KHÔNG để LLM tự chế link:
 *   YouTube Data API (search video THẬT, có caption)
 *   → youtube-transcript (lấy phụ đề)
 *   → Claude (sinh câu hỏi từ transcript)
 *   → gộp vào content/listening.json
 *
 * Dùng:  npm run gen:listening -- "english conversation daily life" 3
 *        npm run gen:listening -- "https://youtu.be/<id>"   (mode dán link, bỏ qua search)
 */
const OUT = resolve('content/listening.json');
const YT_KEY = process.env.YOUTUBE_API_KEY || '';
const arg = process.argv[2] ?? 'easy english listening practice';
const want = Number(process.argv[3] ?? 3);
const bandArg = Number(process.argv[4] ?? 5); // band_level gán cho video (mode dán link: truyền 4 để vào Chặng 1)

interface YtItem { id: { videoId: string }; snippet: { title: string } }
interface YtSearch { items: YtItem[] }

function extractId(s: string): string | null {
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}

async function searchYouTube(query: string, max: number): Promise<{ id: string; title: string }[]> {
  if (!YT_KEY) throw new Error('Thiếu YOUTUBE_API_KEY trong .env');
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.searchParams.set('key', YT_KEY);
  url.searchParams.set('part', 'snippet');
  url.searchParams.set('q', query);
  url.searchParams.set('type', 'video');
  url.searchParams.set('videoCaption', 'closedCaption'); // chỉ video có phụ đề
  url.searchParams.set('relevanceLanguage', 'en');
  url.searchParams.set('maxResults', String(Math.min(10, max * 3)));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`YouTube ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as YtSearch;
  return data.items.filter((i) => i.id?.videoId).map((i) => ({ id: i.id.videoId, title: i.snippet.title }));
}

const QSYS = `Từ transcript một video tiếng Anh, tạo 5-7 câu hỏi nghe hiểu cho người band 4-5. Trả về JSON DUY NHẤT là MẢNG:
{"id":"q1","type":"mcq"|"gap"|"tfng","text":...,"options"?:[...],"answer":...,"explanation": <tiếng Việt>}
answer khớp chính xác option (với mcq/tfng). Câu hỏi bám nội dung transcript.`;

async function buildEntry(videoId: string, title: string) {
  console.log(`  • ${videoId} — ${title}`);
  const transcript = await fetchTranscriptRobust(videoId);
  if (transcript.length < 200) { console.log('    ⚠️ không lấy được phụ đề (hoặc quá ngắn), bỏ qua.'); return null; }
  const raw = await ask(QSYS, `Transcript:\n${transcript.slice(0, 6000)}`, 3000);
  const questions = parseJson<unknown[]>(raw);
  return {
    id: `l-${videoId}`,
    video_id: videoId,
    title,
    source: 'curated' as const,
    transcript,
    questions,
    band_level: bandArg,
  };
}

async function main() {
  const existing = JSON.parse(await readFile(OUT, 'utf8').catch(() => '[]')) as { id: string }[];
  const ids = new Set(existing.map((r) => r.id));

  let candidates: { id: string; title: string }[];
  const manual = extractId(arg);
  if (manual) {
    console.log(`🎧 Mode dán link: ${manual}`);
    candidates = [{ id: manual, title: 'Manual video' }];
  } else {
    console.log(`🎧 Search YouTube: "${arg}"`);
    candidates = await searchYouTube(arg, want);
  }

  const merged = [...existing];
  let added = 0;
  for (const c of candidates) {
    if (added >= want) break;
    if (ids.has(`l-${c.id}`)) continue;
    try {
      const entry = await buildEntry(c.id, c.title);
      if (entry) { merged.push(entry); ids.add(entry.id); added++; }
    } catch (e) {
      console.warn(`    ⚠️ Bỏ qua ${c.id}: ${e instanceof Error ? e.message : e}`);
    }
  }
  await writeFile(OUT, JSON.stringify(merged, null, 2), 'utf8');
  console.log(`✅ Thêm ${added} video → tổng ${merged.length}.`);
}

main().catch((e) => { console.error('❌', e); process.exit(1); });

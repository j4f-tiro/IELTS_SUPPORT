import { YoutubeTranscript } from 'youtube-transcript';

export interface Segment { start: number; duration: number; text: string }

function clean(s: string): string {
  return s.replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim();
}

// Lấy transcript YouTube với timestamp — dùng cho sync phụ đề real-time.
export async function fetchTranscriptSegments(videoId: string): Promise<Segment[]> {
  const tryFetch = async (lang?: string): Promise<Segment[]> => {
    const opts = lang ? { lang } : {};
    const items = await YoutubeTranscript.fetchTranscript(videoId, opts);
    return items.map((i) => ({ start: i.offset / 1000, duration: i.duration / 1000, text: clean(i.text) })).filter((s) => s.text);
  };
  try { return await tryFetch('en'); } catch {
    try { return await tryFetch(); } catch (e) {
      throw new Error(`Không lấy được transcript cho ${videoId}: ${e instanceof Error ? e.message : e}`);
    }
  }
}

// Lấy transcript dạng plain text (dùng cho gen câu hỏi).
export async function fetchTranscriptRobust(videoId: string): Promise<string> {
  const segs = await fetchTranscriptSegments(videoId);
  return segs.map((s) => s.text).join(' ');
}

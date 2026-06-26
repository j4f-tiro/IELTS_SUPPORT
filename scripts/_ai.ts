import 'dotenv/config';

// Shared AI helper cho tất cả content-gen scripts (Node.js, không dùng Vite proxy).
// Đọc key từ .env → gọi trực tiếp DeepSeek / Claude API.
// Thứ tự thử: AI_ORDER trong .env (mặc định: deepseek,claude).

const DS_KEY = process.env.DEEPSEEK_API_KEY || '';
const DS_BASE = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/$/, '');
const DS_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';

const AN_KEY = process.env.ANTHROPIC_API_KEY || '';
const AN_BASE = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
const AN_MODEL = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5-20251001';

const ORDER = (process.env.AI_ORDER || 'deepseek,claude').split(',').map((s) => s.trim());

// Lỗi mang theo HTTP status để retry biết 429/5xx là tạm thời, đáng thử lại.
class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Retry với exponential backoff + jitter — cần thiết khi chạy nhiều script //
// cùng gọi 1 API: 429 (rate limit) và 5xx (server) là tạm thời, thử lại thường qua.
async function withRetry<T>(label: string, fn: () => Promise<T>, tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const status = e instanceof HttpError ? e.status : 0;
      const transient = status === 429 || status >= 500 || status === 0; // 0 = lỗi mạng
      if (!transient || i === tries - 1) throw e;
      const wait = Math.min(30000, 1000 * 2 ** i) + Math.floor(Math.random() * 500); // 1s,2s,4s,8s + jitter
      console.warn(`[_ai] ${label} ${status || 'net'} — thử lại sau ${wait}ms (lần ${i + 1}/${tries})`);
      await sleep(wait);
    }
  }
  throw lastErr;
}

async function callDeepseek(system: string, user: string, max: number): Promise<string> {
  const res = await fetch(`${DS_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${DS_KEY}` },
    body: JSON.stringify({ model: DS_MODEL, max_tokens: max, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (!res.ok) throw new HttpError(res.status, `DeepSeek ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const d = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const t = (d.choices?.[0]?.message?.content ?? '').trim();
  if (!t) throw new Error('DeepSeek phản hồi rỗng');
  return t;
}

async function callClaude(system: string, user: string, max: number): Promise<string> {
  const res = await fetch(`${AN_BASE}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': AN_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: AN_MODEL, max_tokens: max, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!res.ok) throw new HttpError(res.status, `Claude ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const d = (await res.json()) as { content?: { text?: string }[] };
  const t = (d.content ?? []).map((c) => c.text ?? '').join('').trim();
  if (!t) throw new Error('Claude phản hồi rỗng');
  return t;
}

export async function ask(system: string, user: string, maxTokens = 2048): Promise<string> {
  let lastErr: unknown;
  for (const p of ORDER) {
    try {
      if (p === 'deepseek' && DS_KEY) return await withRetry('deepseek', () => callDeepseek(system, user, maxTokens));
      if (p === 'claude' && AN_KEY) return await withRetry('claude', () => callClaude(system, user, maxTokens));
    } catch (e) {
      lastErr = e;
      console.warn(`[_ai] ${p} lỗi, thử provider kế tiếp:`, e instanceof Error ? e.message : e);
    }
  }
  throw lastErr ?? new Error('Không có provider nào khả dụng. Điền DEEPSEEK_API_KEY hoặc ANTHROPIC_API_KEY trong .env.');
}

// Escape unescaped control chars inside JSON string literals (common AI output bug).
function sanitizeJsonControlChars(s: string): string {
  let result = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const code = s.charCodeAt(i);
    if (escaped) { result += c; escaped = false; continue; }
    if (c === '\\' && inString) { result += c; escaped = true; continue; }
    if (c === '"') { inString = !inString; result += c; continue; }
    if (inString && code < 0x20) {
      if (c === '\n') result += '\\n';
      else if (c === '\r') result += '\\r';
      else if (c === '\t') result += '\\t';
      else if (c === '\b') result += '\\b';
      else if (c === '\f') result += '\\f';
      else result += `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }
    result += c;
  }
  return result;
}

// Parse JSON từ phản hồi AI — hỗ trợ cả object {} lẫn array [], bỏ qua ```json fences.
// Tự động sửa: control characters trong string, trailing commas.
export function parseJson<T>(raw: string): T {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  const start = s.search(/[[{]/);
  const lastBrace = s.lastIndexOf('}');
  const lastBracket = s.lastIndexOf(']');
  const end = Math.max(lastBrace, lastBracket);
  if (start !== -1 && end !== -1) s = s.slice(start, end + 1);
  try {
    return JSON.parse(s) as T;
  } catch {
    // Thử sửa: trailing commas + control chars
    const fixed = sanitizeJsonControlChars(s.replace(/,(\s*[}\]])/g, '$1'));
    return JSON.parse(fixed) as T;
  }
}

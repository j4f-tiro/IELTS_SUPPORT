// Multi-provider LLM client — 6 providers, runtime config từ Dexie.
// Fallback chain: thử lần lượt theo priority cho đến khi có kết quả.
// Provider từ Dexie (UI settings) ưu tiên hơn .env fallback.

import { db } from '../db/db';
import type { AIProviderConfig, AIProviderId } from '../db/types';

// Build-time fallback từ .env (Vite define) — dùng khi Dexie chưa có config.
declare const __AI_ORDER__: string[];
declare const __DEEPSEEK_MODEL__: string;
declare const __ANTHROPIC_MODEL__: string;

const DEFAULT_MODELS: Record<AIProviderId, string> = {
  claude:   typeof __ANTHROPIC_MODEL__ !== 'undefined' ? __ANTHROPIC_MODEL__ : 'claude-haiku-4-5-20251001',
  openai:   'gpt-4o-mini',
  deepseek: typeof __DEEPSEEK_MODEL__ !== 'undefined' ? __DEEPSEEK_MODEL__ : 'deepseek-chat',
  gemini:   'gemini-2.0-flash',
  groq:     'llama-3.3-70b-versatile',
  ollama:   'llama3.2',
};

// ── Callers per provider ─────────────────────────────────────────────────────

async function callClaude(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const key = cfg.apiKey;
  const model = cfg.model || DEFAULT_MODELS.claude;
  // Có key trong Dexie → gọi trực tiếp với header browser-access.
  // Không có key → dùng Vite proxy /anthropic (chỉ hoạt động ở dev/preview, không Electron).
  const url = key ? 'https://api.anthropic.com/v1/messages' : '/anthropic/v1/messages';
  const headers: Record<string, string> = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' };
  if (key) { headers['x-api-key'] = key; headers['anthropic-dangerous-direct-browser-access'] = 'true'; }
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model, max_tokens: max, system, messages: [{ role: 'user', content: user }] }) });
  if (!res.ok) throw new Error(`Claude ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { content?: { text?: string }[] };
  return (d.content ?? []).map(c => c.text ?? '').join('').trim();
}

async function callOpenAI(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const model = cfg.model || DEFAULT_MODELS.openai;
  const base = (cfg.baseUrl || 'https://api.openai.com').replace(/\/$/, '');
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model, max_tokens: max, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { choices?: { message?: { content?: string } }[] };
  return (d.choices?.[0]?.message?.content ?? '').trim();
}

async function callDeepseek(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const key = cfg.apiKey;
  const model = cfg.model || DEFAULT_MODELS.deepseek;
  const url = key ? 'https://api.deepseek.com/chat/completions' : '/deepseek/chat/completions';
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (key) headers['authorization'] = `Bearer ${key}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ model, max_tokens: max, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  if (!res.ok) throw new Error(`DeepSeek ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { choices?: { message?: { content?: string } }[] };
  return (d.choices?.[0]?.message?.content ?? '').trim();
}

async function callGemini(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const model = cfg.model || DEFAULT_MODELS.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${cfg.apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: max },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { candidates?: { content: { parts: { text: string }[] } }[] };
  return (d.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
}

async function callGroq(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const model = cfg.model || DEFAULT_MODELS.groq;
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ model, max_tokens: max, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { choices?: { message?: { content?: string } }[] };
  return (d.choices?.[0]?.message?.content ?? '').trim();
}

async function callOllama(system: string, user: string, max: number, cfg: AIProviderConfig): Promise<string> {
  const base = (cfg.baseUrl || 'http://localhost:11434').replace(/\/$/, '');
  const model = cfg.model || DEFAULT_MODELS.ollama;
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, stream: false, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], options: { num_predict: max } }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const d = await res.json() as { message?: { content?: string } };
  return (d.message?.content ?? '').trim();
}

const CALLERS: Record<AIProviderId, (s: string, u: string, m: number, c: AIProviderConfig) => Promise<string>> = {
  claude: callClaude, openai: callOpenAI, deepseek: callDeepseek,
  gemini: callGemini, groq: callGroq, ollama: callOllama,
};

// ── Provider loading ─────────────────────────────────────────────────────────

function envProviders(): AIProviderConfig[] {
  const order = (typeof __AI_ORDER__ !== 'undefined' ? __AI_ORDER__ : []) as string[];
  const LABELS: Record<string, string> = { claude: 'Anthropic Claude', deepseek: 'DeepSeek' };
  return order.filter(id => ['claude', 'deepseek'].includes(id)).map((id, i) => ({
    id: id as AIProviderId, label: LABELS[id] ?? id, enabled: true, priority: i,
  }));
}

async function getActiveProviders(): Promise<AIProviderConfig[]> {
  try {
    const setting = await db.settings.get('ai_providers');
    if (setting?.value) {
      const list = setting.value as AIProviderConfig[];
      const active = list.filter(p => p.enabled && (p.apiKey || p.id === 'ollama'));
      if (active.length) return active.sort((a, b) => a.priority - b.priority);
    }
  } catch { /* table chưa migrate hoặc DB chưa mở */ }
  return envProviders();
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function askLLM<T = string>(
  system: string,
  user: string,
  maxTokens = 2048,
  parse?: (raw: string) => T,
): Promise<{ text: string; data: T; provider: AIProviderId }> {
  const providers = await getActiveProviders();
  if (!providers.length) throw new Error('Chưa cấu hình AI nào. Thêm API key trong tab Cài đặt hoặc điền .env rồi restart.');
  let lastErr: unknown;
  for (const cfg of providers) {
    try {
      const caller = CALLERS[cfg.id];
      if (!caller) continue;
      const text = await caller(system, user, maxTokens, cfg);
      if (!text) throw new Error('phản hồi rỗng');
      const data = parse ? parse(text) : (text as unknown as T);
      return { text, data, provider: cfg.id };
    } catch (e) {
      lastErr = e;
      console.warn(`[LLM] ${cfg.id} lỗi, thử provider kế:`, e instanceof Error ? e.message : e);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

// Gọi nhanh 1 provider để test kết nối (dùng từ AIProviders settings UI).
export async function testProvider(cfg: AIProviderConfig): Promise<string> {
  const caller = CALLERS[cfg.id];
  if (!caller) throw new Error('Provider không hợp lệ');
  return caller('You are a helpful assistant.', 'Reply with exactly: OK', 20, cfg);
}

export function parseJson<T>(raw: string): T {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end !== -1) s = s.slice(start, end + 1);
  return JSON.parse(s) as T;
}

// Legacy exports — giữ cho backward compat (Writing/Speaking dùng useAIConfig hook thay thế)
export const hasLLM = envProviders().length > 0;
export const llmOrderLabel = envProviders().map(p => p.id).join(' → ');

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { AIProviderConfig } from '../db/types';

// Build-time fallback
declare const __AI_ORDER__: string[];
const ENV_ORDER: string[] = typeof __AI_ORDER__ !== 'undefined' ? __AI_ORDER__ : [];

// Hook reactive: đọc config AI từ Dexie → tự update khi user lưu settings.
// Writing/Speaking dùng hook này thay vì import const tĩnh từ llm.ts.
export function useAIConfig() {
  const setting = useLiveQuery(
    () => db.settings.get('ai_providers').catch(() => undefined),
    [],
  );

  if (setting?.value) {
    const list = setting.value as AIProviderConfig[];
    const active = list
      .filter(p => p.enabled && (p.apiKey || p.id === 'ollama'))
      .sort((a, b) => a.priority - b.priority);
    return {
      hasLLM: active.length > 0,
      llmOrderLabel: active.map(p => p.label || p.id).join(' → '),
      providers: list,
    };
  }

  // Fallback khi Dexie chưa có config (dùng .env)
  return {
    hasLLM: ENV_ORDER.length > 0,
    llmOrderLabel: ENV_ORDER.join(' → '),
    providers: null as AIProviderConfig[] | null,
  };
}

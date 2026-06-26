import { useState, useRef } from 'react';
import { db } from '../db/db';
import type { AIProviderConfig, AIProviderId } from '../db/types';
import { useAIConfig } from '../lib/useAIConfig';
import { testProvider } from '../lib/llm';

const DEFAULTS: AIProviderConfig[] = [
  { id: 'claude',   label: 'Anthropic Claude', enabled: false, priority: 0, model: 'claude-haiku-4-5-20251001' },
  { id: 'deepseek', label: 'DeepSeek',          enabled: false, priority: 1, model: 'deepseek-chat' },
  { id: 'groq',     label: 'Groq',              enabled: false, priority: 2, model: 'llama-3.3-70b-versatile' },
  { id: 'gemini',   label: 'Google Gemini',     enabled: false, priority: 3, model: 'gemini-2.0-flash' },
  { id: 'openai',   label: 'OpenAI',            enabled: false, priority: 4, model: 'gpt-4o-mini' },
  { id: 'ollama',   label: 'Local Ollama',      enabled: false, priority: 5, baseUrl: 'http://localhost:11434', model: 'llama3.2' },
];

const ICONS: Record<AIProviderId, string> = {
  claude: '◆', deepseek: '🐋', groq: '⚡', gemini: '♦', openai: '●', ollama: '🦙',
};

const PLACEHOLDERS: Partial<Record<AIProviderId, string>> = {
  claude: 'sk-ant-...', deepseek: 'sk-...', groq: 'gsk_...', gemini: 'AIza...', openai: 'sk-...',
};

const FREE_BADGE: Partial<Record<AIProviderId, string>> = {
  groq: 'free', gemini: 'free tier', ollama: 'local',
};

export default function AIProviders() {
  const { providers: savedProviders } = useAIConfig();
  const [list, setList] = useState<AIProviderConfig[]>(() =>
    savedProviders ?? DEFAULTS,
  );
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [testing, setTesting] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const dragIdx = useRef<number | null>(null);

  // Sync khi Dexie load xong lần đầu
  const initialized = useRef(false);
  if (!initialized.current && savedProviders) {
    initialized.current = true;
    setList(savedProviders);
  }

  function update(id: AIProviderId, patch: Partial<AIProviderConfig>) {
    setList(l => l.map(p => p.id === id ? { ...p, ...patch } : p));
    setSaved(false);
  }

  async function save() {
    await db.settings.put({ key: 'ai_providers', value: list });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function test(cfg: AIProviderConfig) {
    setTesting(t => ({ ...t, [cfg.id]: '...' }));
    try {
      await testProvider(cfg);
      setTesting(t => ({ ...t, [cfg.id]: 'OK ✓' }));
    } catch (e) {
      setTesting(t => ({ ...t, [cfg.id]: `Lỗi: ${e instanceof Error ? e.message.slice(0, 60) : e}` }));
    }
    setTimeout(() => setTesting(t => { const n = { ...t }; delete n[cfg.id]; return n; }), 4000);
  }

  // Drag-and-drop reorder
  function onDragStart(i: number) { dragIdx.current = i; }
  function onDragOver(e: React.DragEvent, i: number) {
    e.preventDefault();
    if (dragIdx.current === null || dragIdx.current === i) return;
    const next = [...list];
    const [moved] = next.splice(dragIdx.current, 1);
    next.splice(i, 0, moved);
    dragIdx.current = i;
    setList(next.map((p, idx) => ({ ...p, priority: idx })));
    setSaved(false);
  }
  function onDragEnd() { dragIdx.current = null; }

  async function detectOllama(cfg: AIProviderConfig) {
    const base = cfg.baseUrl || 'http://localhost:11434';
    try {
      const res = await fetch(`${base}/api/tags`);
      if (res.ok) {
        const d = await res.json() as { models?: { name: string }[] };
        const first = d.models?.[0]?.name;
        if (first) update('ollama', { model: first.split(':')[0] });
        setTesting(t => ({ ...t, ollama: first ? `Detected: ${first}` : 'Ollama OK (no models loaded)' }));
      } else { throw new Error(`${res.status}`); }
    } catch (e) { setTesting(t => ({ ...t, ollama: `Không kết nối được: ${base}` })); }
    setTimeout(() => setTesting(t => { const n = { ...t }; delete n.ollama; return n; }), 4000);
  }

  return (
    <div className="ai-providers">
      <div className="ai-providers-header">
        <h3>🤖 AI Providers</h3>
        <p className="ai-providers-hint">
          Kéo ⠿ để đổi thứ tự ưu tiên. Provider đầu tiên được thử trước; nếu lỗi tự fallback sang kế tiếp.
          Key điền ở đây lưu trên máy (IndexedDB), không gửi đi đâu.
        </p>
      </div>

      <div className="ai-provider-list">
        {list.map((p, i) => (
          <div
            key={p.id}
            className={`ai-provider-card ${p.enabled ? 'enabled' : ''}`}
            draggable
            onDragStart={() => onDragStart(i)}
            onDragOver={e => onDragOver(e, i)}
            onDragEnd={onDragEnd}
          >
            <span className="ai-drag-handle" title="Kéo để đổi thứ tự">⠿⠿</span>

            <span className="ai-icon">{ICONS[p.id]}</span>
            <span className="ai-label">
              {p.label}
              {FREE_BADGE[p.id] && <span className="badge-free">{FREE_BADGE[p.id]}</span>}
            </span>

            <span className={`ai-status ${p.enabled && (p.apiKey || p.id === 'ollama') ? 'active' : 'inactive'}`}>
              {p.enabled && (p.apiKey || p.id === 'ollama') ? '● Hoạt động' : '○ Tắt'}
            </span>

            <label className="ai-toggle">
              <input type="checkbox" checked={p.enabled} onChange={e => update(p.id, { enabled: e.target.checked })} />
              <span className="toggle-track" />
            </label>

            {p.id === 'ollama' ? (
              <div className="ai-key-row">
                <input
                  type="text"
                  placeholder="http://localhost:11434"
                  value={p.baseUrl || ''}
                  onChange={e => update(p.id, { baseUrl: e.target.value })}
                />
                <button className="btn sm" onClick={() => detectOllama(p)}>Detect</button>
                <button className="btn sm primary" onClick={() => void test(p)}>Test</button>
              </div>
            ) : (
              <div className="ai-key-row">
                <div className="ai-key-input-wrap">
                  <input
                    type={showKey[p.id] ? 'text' : 'password'}
                    placeholder={PLACEHOLDERS[p.id] || 'API key...'}
                    value={p.apiKey || ''}
                    onChange={e => update(p.id, { apiKey: e.target.value })}
                  />
                  <button
                    className="btn-icon"
                    onClick={() => setShowKey(s => ({ ...s, [p.id]: !s[p.id] }))}
                    title={showKey[p.id] ? 'Ẩn' : 'Hiện'}
                  >
                    {showKey[p.id] ? '🙈' : '👁'}
                  </button>
                </div>
                <button
                  className="btn sm primary"
                  disabled={!p.apiKey || !!testing[p.id]}
                  onClick={() => void test(p)}
                >
                  {testing[p.id] ?? 'Test'}
                </button>
              </div>
            )}

            {testing[p.id] && testing[p.id] !== '...' && (
              <div className={`ai-test-result ${testing[p.id]?.startsWith('Lỗi') ? 'err' : 'ok'}`}>
                {testing[p.id]}
              </div>
            )}

            <div className="ai-model-row">
              <label>Model:</label>
              <input
                type="text"
                value={p.model || ''}
                onChange={e => update(p.id, { model: e.target.value })}
                placeholder="mặc định"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="ai-providers-footer">
        <button className="btn primary" onClick={() => void save()}>
          {saved ? '✓ Đã lưu' : 'Lưu cài đặt'}
        </button>
        <span className="ai-note">Các phần Writing & Speaking cần ít nhất 1 provider hoạt động.</span>
      </div>
    </div>
  );
}

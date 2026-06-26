import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { stateId, stateLabel } from '../../db/srs';

// Danh sách toàn bộ từ vựng kiểu Anki: trạng thái SRS + lịch ôn + tìm kiếm + lọc.
type Filter = 'all' | 'new' | 'learning' | 'due';

function fmtDue(due: Date, now = new Date()): string {
  const days = Math.round((due.getTime() - now.getTime()) / 86400000);
  if (due <= now) return 'tới hạn';
  if (days === 0) return 'hôm nay';
  if (days === 1) return 'ngày mai';
  return `sau ${days} ngày`;
}

export default function VocabList() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [deckFilter, setDeckFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const data = useLiveQuery(async () => {
    const [vocab, states] = await Promise.all([
      db.vocab.toArray(),
      db.srs_state.where('item_type').equals('vocab').toArray(),
    ]);
    const byId = new Map(states.map((s) => [s.id, s]));
    const rows = vocab.map((v) => ({ vocab: v, state: byId.get(stateId('vocab', v.id)) }));
    const decks = [...new Set(vocab.map((v) => v.deck || 'General'))].sort();
    return { rows, decks };
  }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    const kw = q.trim().toLowerCase();
    const now = new Date();
    return data.rows.filter(({ vocab, state }) => {
      if (kw && !vocab.word.toLowerCase().includes(kw) && !vocab.meaning_vi.toLowerCase().includes(kw)) return false;
      if (deckFilter !== 'all' && (vocab.deck || 'General') !== deckFilter) return false;
      if (filter === 'new') return !state;
      if (filter === 'learning') return !!state && (state.card.state === 1 || state.card.state === 3);
      if (filter === 'due') return !!state && new Date(state.card.due) <= now;
      return true;
    });
  }, [data, q, filter, deckFilter]);

  if (!data) return <p><span className="spinner" /> Đang tải…</p>;

  const { rows, decks } = data;
  const now = new Date();
  const counts = {
    all: rows.length,
    new: rows.filter((r) => !r.state).length,
    learning: rows.filter((r) => r.state && (r.state.card.state === 1 || r.state.card.state === 3)).length,
    due: rows.filter((r) => r.state && new Date(r.state.card.due) <= now).length,
  };

  const totalPages = Math.ceil(filtered.length / pageSize);
  const pagedRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <>
      <div className="toolbar">
        <input 
          className="gap-input" 
          style={{ maxWidth: 280 }} 
          placeholder="🔍 Tìm từ hoặc nghĩa…" 
          value={q} 
          onChange={(e) => { setQ(e.target.value); setPage(1); }} 
        />
        <select
          className="gap-input"
          style={{ maxWidth: 200 }}
          value={deckFilter}
          onChange={(e) => { setDeckFilter(e.target.value); setPage(1); }}
        >
          <option value="all">Tất cả deck</option>
          {decks.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <div className="segmented">
          {(['all', 'new', 'learning', 'due'] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? 'active' : ''} onClick={() => { setFilter(f); setPage(1); }}>
              {({ all: 'Tất cả', new: 'Mới', learning: 'Đang học', due: 'Tới hạn' } as const)[f]} ({counts[f]})
            </button>
          ))}
        </div>
      </div>

      <table className="vocab-table">
        <thead>
          <tr><th>Từ</th><th>Nghĩa</th><th>Deck</th><th>Trạng thái</th><th>Ôn tiếp</th></tr>
        </thead>
        <tbody>
          {pagedRows.map(({ vocab, state }) => (
            <tr key={vocab.id}>
              <td>
                <div style={{ fontWeight: 600 }}>{vocab.word}</div>
                {vocab.ipa && <div className="meta">{vocab.ipa}</div>}
              </td>
              <td>
                {vocab.meaning_vi}
                {vocab.example && <div className="meta" style={{ fontStyle: 'italic' }}>"{vocab.example}"</div>}
              </td>
              <td><span className="tag">{vocab.deck || 'General'}</span></td>
              <td><span className={`tag ${!state ? '' : ''}`}>{stateLabel(state?.card.state)}</span></td>
              <td className="meta">{state ? fmtDue(new Date(state.card.due)) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      
      {totalPages > 1 && (
        <div className="pagination" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 16, marginTop: 16 }}>
          <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>← Trang trước</button>
          <span>Trang {page} / {totalPages}</span>
          <button className="btn ghost sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Trang sau →</button>
        </div>
      )}

      {filtered.length === 0 && <div className="empty">Không có từ nào khớp.</div>}
    </>
  );
}

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { countDue } from '../../db/srs';
import { getStreak, todayStr } from '../../lib/studyLog';
import type { Skill } from '../../db/types';

type Tab = 'home' | Skill | 'stats' | 'roadmap';

const DEFAULT_STATS = {
  vocabDue: 0, readingCount: 0, writingCount: 0,
  speakingCount: 0, listeningCount: 0, grammarCount: 0,
  streak: 0, minutesToday: 0, itemsToday: 0, error: false,
};

export default function Home({ go }: { go: (t: Tab) => void }) {
  const stats = useLiveQuery(async () => {
    try {
      const vocabTotal = await db.vocab.count();
      const vocabDue = await countDue('vocab', vocabTotal);
      const readingCount = await db.reading.count();
      const writingCount = await db.writing_prompt.count();
      const speakingCount = await db.speaking_prompt.count();
      const listeningCount = await db.listening.count();
      const grammarCount = await db.grammar.count();
      const streak = await getStreak();
      const today = todayStr();
      const todayLogs = await db.study_log.where('date').equals(today).toArray();
      const minutesToday = todayLogs.reduce((s, l) => s + l.minutes, 0);
      const itemsToday = todayLogs.reduce((s, l) => s + l.items_done, 0);
      return { vocabDue, readingCount, writingCount, speakingCount, listeningCount, grammarCount, streak, minutesToday, itemsToday, error: false };
    } catch (e) {
      console.error('Home stats query failed:', e);
      return { ...DEFAULT_STATS, error: true };
    }
  }, []);

  if (!stats) return <p><span className="spinner" /> Đang tải…</p>;
  if (stats.error) return <p>⚠️ Không load được dữ liệu. Thử <button className="btn primary sm" onClick={() => { indexedDB.deleteDatabase('ielts-trainer'); location.reload(); }}>Reset DB & tải lại</button></p>;

  const tasks: { skill: Skill; icon: string; title: string; desc: string }[] = [
    { skill: 'vocab', icon: '📚', title: 'Ôn từ vựng', desc: stats.vocabDue > 0 ? `${stats.vocabDue} thẻ tới hạn` : 'Đã xong hôm nay ✓' },
    { skill: 'grammar', icon: '🔤', title: 'Ngữ pháp', desc: `${stats.grammarCount} bài cơ bản` },
    { skill: 'reading', icon: '📖', title: 'Luyện Reading', desc: `${stats.readingCount} đề có sẵn` },
    { skill: 'writing', icon: '✍️', title: 'Viết & chấm', desc: `${stats.writingCount} đề · Claude chấm` },
    { skill: 'listening', icon: '🎧', title: 'Luyện nghe', desc: stats.listeningCount > 0 ? `${stats.listeningCount} video` : 'Dán link để nghe' },
    { skill: 'speaking', icon: '🗣️', title: 'Luyện nói', desc: `${stats.speakingCount} câu hỏi` },
  ];

  return (
    <>
      <h1 className="page-title">Chào! Hôm nay học gì? 👋</h1>
      <p className="page-sub">{todayStr()} · học đều 4 kỹ năng + từ vựng để lên band 5.5</p>

      <div className="grid grid-3" style={{ marginBottom: 24 }}>
        <div className="card stat"><div className="num">🔥 {stats.streak}</div><div className="lbl">ngày streak</div></div>
        <div className="card stat"><div className="num">{stats.minutesToday}</div><div className="lbl">phút học hôm nay</div></div>
        <div className="card stat"><div className="num">{stats.itemsToday}</div><div className="lbl">mục đã làm hôm nay</div></div>
      </div>

      <div className="card" style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 14, borderLeft: '4px solid var(--primary, #4f7cff)' }}>
        <div style={{ fontSize: 30 }}>🗺️</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600 }}>Lộ trình band 3.5 → 5.5</div>
          <div className="meta">Học lần lượt theo chặng, chia theo band — xem mình đang ở đâu & việc tiếp theo</div>
        </div>
        <button className="btn primary sm" onClick={() => go('roadmap')}>Xem lộ trình</button>
      </div>

      <h3>Việc hôm nay</h3>
      <div className="grid grid-2">
        {tasks.map((t) => (
          <div key={t.skill} className="card" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ fontSize: 30 }}>{t.icon}</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{t.title}</div>
              <div className="meta">{t.desc}</div>
            </div>
            <button className="btn primary sm" onClick={() => go(t.skill)}>Bắt đầu</button>
          </div>
        ))}
      </div>
    </>
  );
}

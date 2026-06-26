import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { stateLabel } from '../../db/srs';
import { getStreak, todayStr } from '../../lib/studyLog';

// Trang tổng quan: tiến độ học, độ chính xác đúng/sai, band trung bình, nhịp 7 ngày.
export default function Stats() {
  const data = useLiveQuery(async () => {
    const [vocab, srs, results, writing, speaking, logs] = await Promise.all([
      db.vocab.count(),
      db.srs_state.where('item_type').equals('vocab').toArray(),
      db.exercise_result.toArray(),
      db.writing_submission.toArray(),
      db.speaking_attempt.toArray(),
      db.study_log.toArray(),
    ]);
    const streak = await getStreak();

    // Vocab theo trạng thái
    const now = new Date();
    const vocabState = { learned: srs.length, due: srs.filter((s) => new Date(s.card.due) <= now).length };
    const stateBreak: Record<string, number> = {};
    for (const s of srs) {
      const lbl = stateLabel(s.card.state);
      stateBreak[lbl] = (stateBreak[lbl] ?? 0) + 1;
    }

    // Reading/Listening accuracy
    const acc = (skill: string) => {
      const rs = results.filter((r) => r.skill === skill);
      const correct = rs.reduce((a, r) => a + r.correct, 0);
      const total = rs.reduce((a, r) => a + r.total, 0);
      return { attempts: rs.length, correct, total, pct: total ? Math.round((correct / total) * 100) : 0 };
    };
    const reading = acc('reading');
    const listening = acc('listening');
    const grammar = acc('grammar');

    // Band trung bình
    const avg = (arr: number[]) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : 0);
    const wBands = writing.map((w) => w.band_estimate ?? 0).filter((b) => b > 0);
    const sBands = speaking.map((s) => s.feedback?.overall_band ?? 0).filter((b) => b > 0);

    // Nhịp 7 ngày (phút/ngày)
    const days: { day: string; minutes: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = todayStr(d);
      const mins = logs.filter((l) => l.date === key).reduce((a, l) => a + l.minutes, 0);
      days.push({ day: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()], minutes: mins });
    }
    const totalMinutes = logs.reduce((a, l) => a + l.minutes, 0);

    return {
      vocabTotal: vocab, vocabState, stateBreak,
      reading, listening, grammar,
      writing: { count: wBands.length, avg: avg(wBands), last: wBands[wBands.length - 1] ?? 0 },
      speaking: { count: sBands.length, avg: avg(sBands) },
      streak, days, totalMinutes,
    };
  }, []);

  if (!data) return <p><span className="spinner" /> Đang tải…</p>;

  const maxMin = Math.max(10, ...data.days.map((d) => d.minutes));

  return (
    <>
      <h1 className="page-title">Tổng quan tiến độ</h1>
      <p className="page-sub">Theo dõi nhịp học, độ chính xác và band ước lượng</p>

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <div className="card stat"><div className="num">🔥 {data.streak}</div><div className="lbl">ngày streak</div></div>
        <div className="card stat"><div className="num">{data.totalMinutes}</div><div className="lbl">tổng phút học</div></div>
        <div className="card stat"><div className="num">{data.vocabState.learned}/{data.vocabTotal}</div><div className="lbl">từ đã học</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Nhịp học 7 ngày (phút)</h3>
        <div className="bar-chart">
          {data.days.map((d, i) => (
            <div key={i} className="bar-col">
              <div className="bar-lbl">{d.minutes || ''}</div>
              <div className="bar" style={{ height: `${(d.minutes / maxMin) * 100}%` }} />
              <div className="bar-lbl">{d.day}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>📖 Reading</h3>
          <div className="stat-row"><span>Số lần làm</span><b>{data.reading.attempts}</b></div>
          <div className="stat-row"><span>Câu đúng</span><b>{data.reading.correct}/{data.reading.total}</b></div>
          <div className="stat-row"><span>Độ chính xác</span><b style={{ color: 'var(--good)' }}>{data.reading.pct}%</b></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🎧 Listening</h3>
          <div className="stat-row"><span>Số lần làm</span><b>{data.listening.attempts}</b></div>
          <div className="stat-row"><span>Câu đúng</span><b>{data.listening.correct}/{data.listening.total}</b></div>
          <div className="stat-row"><span>Độ chính xác</span><b style={{ color: 'var(--good)' }}>{data.listening.pct}%</b></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🔤 Ngữ pháp</h3>
          <div className="stat-row"><span>Số lần làm</span><b>{data.grammar.attempts}</b></div>
          <div className="stat-row"><span>Câu đúng</span><b>{data.grammar.correct}/{data.grammar.total}</b></div>
          <div className="stat-row"><span>Độ chính xác</span><b style={{ color: 'var(--good)' }}>{data.grammar.pct}%</b></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>✍️ Writing</h3>
          <div className="stat-row"><span>Số bài đã chấm</span><b>{data.writing.count}</b></div>
          <div className="stat-row"><span>Band trung bình</span><b>{data.writing.avg || '—'}</b></div>
          <div className="stat-row"><span>Band gần nhất</span><b>{data.writing.last || '—'}</b></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>🗣️ Speaking</h3>
          <div className="stat-row"><span>Số lần luyện</span><b>{data.speaking.count}</b></div>
          <div className="stat-row"><span>Band trung bình</span><b>{data.speaking.avg || '—'}</b></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>📚 Từ vựng</h3>
          <div className="stat-row"><span>Tới hạn hôm nay</span><b>{data.vocabState.due}</b></div>
          {Object.entries(data.stateBreak).map(([k, v]) => (
            <div key={k} className="stat-row"><span>{k}</span><b>{v}</b></div>
          ))}
          <div className="stat-row"><span>Chưa học</span><b>{data.vocabTotal - data.vocabState.learned}</b></div>
        </div>
      </div>
    </>
  );
}

import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { Reading as ReadingType, Question } from '../../db/types';
import { logStudy, logExercise } from '../../lib/studyLog';
import BandFilter, { stageOf } from '../../components/BandFilter';

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[.,!?;:]/g, '');
}

export default function Reading({ openId }: { openId?: string }) {
  const list = useLiveQuery(() => db.reading.toArray(), []);
  const results = useLiveQuery(() => db.exercise_result.where('skill').equals('reading').toArray(), []);
  const [active, setActive] = useState<ReadingType | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);
  const [band, setBand] = useState<number | null>(null);

  // Deep-link từ Lộ trình: mở thẳng đúng đề khi được trỏ địa chỉ.
  useEffect(() => {
    if (!openId || !list) return;
    const found = list.find((r) => r.id === openId);
    if (found) { setActive(found); setAnswers({}); setGraded(false); }
  }, [openId, list]);

  if (!list) return <p><span className="spinner" /> Đang tải…</p>;

  if (!active) {
    const sorted = [...list].sort((a, b) => a.band_level - b.band_level);
    const shown = band === null ? sorted : sorted.filter((r) => r.band_level === band);
    return (
      <>
        <h1 className="page-title">Reading</h1>
        <p className="page-sub">{list.length} đề · chọn một đề để bắt đầu</p>
        {list.length === 0 ? (
          <div className="card empty">
            <p>Chưa có đề nào.</p>
            <p>Chạy <code>npm run gen:reading</code> để sinh thêm đề vào <code>content/reading.json</code>.</p>
          </div>
        ) : (
          <>
          <BandFilter bands={list.map((r) => r.band_level)} value={band} onChange={setBand} />
          {shown.map((r) => {
            const attempts = (results ?? []).filter((x) => x.ref_id === r.id);
            const best = attempts.length ? Math.max(...attempts.map((a) => a.correct)) : null;
            return (
              <div key={r.id} className="list-item" onClick={() => { setActive(r); setAnswers({}); setGraded(false); }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{r.title}</div>
                  <div className="meta">
                    band {r.band_level} · {stageOf(r.band_level)} · {r.questions.length} câu hỏi
                    {attempts.length > 0 && ` · đã làm ${attempts.length} lần · tốt nhất ${best}/${r.questions.length}`}
                  </div>
                </div>
                <span className="btn sm" style={{ marginLeft: 'auto' }}>{attempts.length ? 'Làm lại →' : 'Làm bài →'}</span>
              </div>
            );
          })}
          </>
        )}
      </>
    );
  }

  const score = active.questions.filter((q) => normalize(answers[q.id] ?? '') === normalize(q.answer)).length;
  const activeAttempts = (results ?? []).filter((x) => x.ref_id === active.id);

  const submit = async () => {
    setGraded(true);
    await logStudy('reading', active.questions.length, 5);
    await logExercise('reading', active.id, active.title, score, active.questions.length);
  };

  return (
    <>
      <button className="btn ghost sm" onClick={() => setActive(null)}>← Danh sách đề</button>
      <h1 className="page-title" style={{ marginTop: 12 }}>{active.title}</h1>
      {graded && (
        <div className="banner">Kết quả: <b>{score}/{active.questions.length}</b> câu đúng. Xem giải thích bên dưới.</div>
      )}
      {activeAttempts.length > 0 && (
        <p className="meta" style={{ marginTop: -8, marginBottom: 16 }}>
          Lịch sử: {activeAttempts.slice(-5).reverse().map((a) => `${a.correct}/${a.total}`).join(' · ')}
          {' '}({activeAttempts.length} lần)
        </p>
      )}
      <div className="reading-layout">
        <div className="card passage">{active.passage}</div>
        <div>
          {active.questions.map((q, i) => (
            <QuestionItem
              key={q.id}
              q={q}
              n={i + 1}
              value={answers[q.id] ?? ''}
              graded={graded}
              onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
            />
          ))}
          {!graded ? (
            <button className="btn primary" onClick={() => void submit()}>Nộp bài & chấm</button>
          ) : (
            <button className="btn" onClick={() => { setAnswers({}); setGraded(false); }}>Làm lại</button>
          )}
        </div>
      </div>
    </>
  );
}

function QuestionItem({
  q, n, value, graded, onChange,
}: {
  q: Question; n: number; value: string; graded: boolean; onChange: (v: string) => void;
}) {
  const correct = normalize(value) === normalize(q.answer);
  return (
    <div className="q">
      <div className="qtext">{n}. {q.text}</div>

      {/* Summary completion: word bank dạng chip có thể bấm chọn */}
      {q.type === 'summary' && q.options ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          {q.options.map((opt) => {
            const isSelected = value === opt;
            const isCorrect = graded && opt === q.answer;
            const isWrong = graded && isSelected && opt !== q.answer;
            return (
              <button
                key={opt}
                disabled={graded}
                onClick={() => onChange(isSelected ? '' : opt)}
                style={{
                  padding: '5px 14px', borderRadius: 999, fontSize: 14, cursor: graded ? 'default' : 'pointer',
                  border: '1.5px solid',
                  borderColor: isCorrect ? 'var(--good, #22c55e)' : isWrong ? 'var(--bad, #ef4444)' : isSelected ? 'var(--primary, #4f7cff)' : 'var(--border, #ddd)',
                  background: isCorrect ? 'rgba(34,197,94,.12)' : isWrong ? 'rgba(239,68,68,.1)' : isSelected ? 'var(--primary, #4f7cff)' : 'transparent',
                  color: isSelected && !graded ? '#fff' : isCorrect ? 'var(--good, #22c55e)' : isWrong ? 'var(--bad, #ef4444)' : 'inherit',
                  fontWeight: isSelected ? 600 : 400,
                  transition: 'all 0.12s',
                }}
              >{opt}</button>
            );
          })}
        </div>

      /* MCQ, TFNG, Matching Heading: radio buttons */
      ) : q.options ? (
        q.options.map((opt) => {
          let cls = 'opt';
          if (value === opt) cls += ' selected';
          if (graded && opt === q.answer) cls = 'opt correct';
          if (graded && value === opt && opt !== q.answer) cls = 'opt wrong';
          return (
            <label key={opt} className={cls}>
              <input
                type="radio"
                name={q.id}
                checked={value === opt}
                disabled={graded}
                onChange={() => onChange(opt)}
                style={{ marginRight: 8 }}
              />
              {opt}
            </label>
          );
        })

      /* Gap fill: text input */
      ) : (
        <input
          className="gap-input"
          placeholder="Điền câu trả lời…"
          value={value}
          disabled={graded}
          onChange={(e) => onChange(e.target.value)}
          style={graded ? { borderColor: correct ? 'var(--good)' : 'var(--bad)' } : undefined}
        />
      )}

      {graded && (
        <div className="explain">
          {!correct && <div>Đáp án đúng: <b>{q.answer}</b></div>}
          {q.explanation}
        </div>
      )}
    </div>
  );
}

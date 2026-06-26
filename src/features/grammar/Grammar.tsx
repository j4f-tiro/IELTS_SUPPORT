import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { GrammarLesson, GrammarQuestion } from '../../db/types';
import { logStudy, logExercise } from '../../lib/studyLog';

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[.,!?;:]/g, '').replace(/\s+/g, ' ');
}

// 'build' là tự viết — không chấm đúng/sai, chỉ hiện câu mẫu để tự so sánh.
const isGradable = (q: GrammarQuestion) => q.type !== 'build';

export default function Grammar({ openId }: { openId?: string }) {
  const lessons = useLiveQuery(() => db.grammar.orderBy('band').toArray(), []);
  const results = useLiveQuery(() => db.exercise_result.where('skill').equals('grammar').toArray(), []);
  const [active, setActive] = useState<GrammarLesson | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);

  // Deep-link từ Lộ trình: mở thẳng đúng bài.
  useEffect(() => {
    if (!openId || !lessons) return;
    const found = lessons.find((l) => l.id === openId);
    if (found) { setActive(found); setAnswers({}); setGraded(false); }
  }, [openId, lessons]);

  if (!lessons) return <p><span className="spinner" /> Đang tải…</p>;

  if (!active) {
    return (
      <>
        <h1 className="page-title">Ngữ pháp 🔤</h1>
        <p className="page-sub">{lessons.length} bài · ngữ pháp IELTS từ cơ bản đến nâng cao (band 3 → 7)</p>
        {lessons.length === 0 ? (
          <div className="card empty"><p>Chưa có bài ngữ pháp nào.</p></div>
        ) : (
          lessons.map((l) => {
            const attempts = (results ?? []).filter((x) => x.ref_id === l.id);
            const gradable = l.questions.filter(isGradable).length;
            const best = attempts.length ? Math.max(...attempts.map((a) => a.correct)) : null;
            return (
              <div key={l.id} className="list-item" onClick={() => { setActive(l); setAnswers({}); setGraded(false); }}>
                <span className="tag">band {l.band}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{l.title}</div>
                  <div className="meta">
                    {l.questions.length} câu
                    {attempts.length > 0 && ` · đã làm ${attempts.length} lần · tốt nhất ${best}/${gradable}`}
                  </div>
                </div>
                <span className="btn sm">{attempts.length ? 'Ôn lại →' : 'Học →'}</span>
              </div>
            );
          })
        )}
      </>
    );
  }

  const gradable = active.questions.filter(isGradable);
  const score = gradable.filter((q) => normalize(answers[q.id] ?? '') === normalize(q.answer)).length;

  const submit = async () => {
    setGraded(true);
    await logStudy('grammar', active.questions.length, 4);
    await logExercise('grammar', active.id, active.title, score, gradable.length);
  };

  return (
    <>
      <button className="btn ghost sm" onClick={() => setActive(null)}>← Danh sách bài</button>
      <h1 className="page-title" style={{ marginTop: 12 }}>{active.title}</h1>

      <div className="card" style={{ marginBottom: 16, background: 'var(--bg-card)' }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>📘 Ghi nhớ</div>
        <div className="meta" style={{ lineHeight: 1.6 }}>{active.explain}</div>
      </div>

      {graded && (
        <div className="banner">Kết quả: <b>{score}/{gradable.length}</b> câu đúng (câu "viết" không tính điểm, xem câu mẫu bên dưới).</div>
      )}

      {active.questions.map((q, i) => (
        <GrammarQ
          key={q.id}
          q={q}
          n={i + 1}
          value={answers[q.id] ?? ''}
          graded={graded}
          onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))}
        />
      ))}

      {!graded ? (
        <button className="btn primary" onClick={() => void submit()}>Nộp & chấm</button>
      ) : (
        <button className="btn" onClick={() => { setAnswers({}); setGraded(false); }}>Làm lại</button>
      )}
    </>
  );
}

function GrammarQ({ q, n, value, graded, onChange }: {
  q: GrammarQuestion; n: number; value: string; graded: boolean; onChange: (v: string) => void;
}) {
  const correct = normalize(value) === normalize(q.answer);
  const isBuild = q.type === 'build';

  return (
    <div className="q">
      <div className="qtext">{n}. {q.text}</div>

      {q.type === 'mcq' && q.options ? (
        q.options.map((opt) => {
          let cls = 'opt';
          if (value === opt) cls += ' selected';
          if (graded && opt === q.answer) cls = 'opt correct';
          if (graded && value === opt && opt !== q.answer) cls = 'opt wrong';
          return (
            <label key={opt} className={cls}>
              <input type="radio" name={q.id} checked={value === opt} disabled={graded} onChange={() => onChange(opt)} style={{ marginRight: 8 }} />
              {opt}
            </label>
          );
        })
      ) : (
        <input
          className="gap-input"
          placeholder={isBuild ? 'Viết câu của bạn…' : q.type === 'order' ? 'Gõ câu hoàn chỉnh…' : 'Điền đáp án…'}
          value={value}
          disabled={graded}
          onChange={(e) => onChange(e.target.value)}
          style={graded && !isBuild ? { borderColor: correct ? 'var(--good)' : 'var(--bad)' } : undefined}
        />
      )}

      {graded && (
        <div className="explain">
          {isBuild ? (
            <div>Câu mẫu: <b>{q.answer}</b></div>
          ) : (
            !correct && <div>Đáp án đúng: <b>{q.answer}</b></div>
          )}
          {q.explanation}
        </div>
      )}
    </div>
  );
}

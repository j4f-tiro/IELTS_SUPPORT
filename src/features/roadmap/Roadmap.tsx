import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import { ensureVocab } from '../../db/seed';
import type { Skill } from '../../db/types';
import { STAGES, SKILLS_IN_STAGE, buildDailyPlan, type PlanDay } from './stages';

type Tab = 'home' | Skill | 'stats' | 'roadmap';

interface Mission {
  skill: Skill;
  icon: string;
  label: string;
  emptyHint: string;
  total: number;
  done: number;
}

const PASS_THRESHOLD = 0.6; // Reading/Listening tính "đạt" khi điểm tốt nhất >= 60%

export default function Roadmap({ go }: { go: (t: Tab, ref?: string) => void }) {
  // Lộ trình cần đếm vocab → tải vocab theo yêu cầu khi mở.
  useEffect(() => { void ensureVocab(); }, []);
  const [openPlan, setOpenPlan] = useState<string | null>(null); // id chặng đang mở lịch ngày

  const stages = useLiveQuery(async () => {
    const [readings, listenings, writings, speakings, grammars, vocab, srs, exResults, wSubs, sAtts] = await Promise.all([
      db.reading.toArray(),
      db.listening.toArray(),
      db.writing_prompt.toArray(),
      db.speaking_prompt.toArray(),
      db.grammar.toArray(),
      db.vocab.toArray(),
      db.srs_state.where('item_type').equals('vocab').toArray(),
      db.exercise_result.toArray(),
      db.writing_submission.toArray(),
      db.speaking_attempt.toArray(),
    ]);

    const studiedVocab = new Set(srs.map((s) => s.item_id));
    const passedRef = new Set<string>();
    for (const r of exResults) if (r.total > 0 && r.correct / r.total >= PASS_THRESHOLD) passedRef.add(r.ref_id);
    const writtenPrompts = new Set(wSubs.map((s) => s.prompt_id));
    const spokenPrompts = new Set(sAtts.map((a) => a.prompt_id));
    const inBands = (b: number | undefined, bands: number[]) => b != null && bands.includes(b);

    return STAGES.map((stage) => {
      const missions: Mission[] = SKILLS_IN_STAGE.map(({ skill, icon, label, emptyHint }) => {
        let total = 0;
        let done = 0;
        if (skill === 'vocab') {
          const ids = vocab.filter((v) => stage.vocabDecks.some((d) => (v.deck || '').includes(d))).map((v) => v.id);
          total = ids.length;
          done = ids.filter((id) => studiedVocab.has(id)).length;
        } else if (skill === 'grammar') {
          const items = grammars.filter((g) => inBands(g.band, stage.bands));
          total = items.length;
          done = items.filter((g) => passedRef.has(g.id)).length;
        } else if (skill === 'reading') {
          const items = readings.filter((r) => inBands(r.band_level, stage.bands));
          total = items.length;
          done = items.filter((r) => passedRef.has(r.id)).length;
        } else if (skill === 'listening') {
          const items = listenings.filter((l) => inBands(l.band_level, stage.bands));
          total = items.length;
          done = items.filter((l) => passedRef.has(l.id)).length;
        } else if (skill === 'writing') {
          const items = writings.filter((w) => inBands(w.band_level, stage.bands));
          total = items.length;
          done = items.filter((w) => writtenPrompts.has(w.id)).length;
        } else if (skill === 'speaking') {
          const items = speakings.filter((s) => inBands(s.band_level, stage.bands));
          total = items.length;
          done = items.filter((s) => spokenPrompts.has(s.id)).length;
        }
        return { skill, icon, label, emptyHint, total, done };
      });
      const totalAll = missions.reduce((a, m) => a + m.total, 0);
      const doneAll = missions.reduce((a, m) => a + m.done, 0);
      const pct = totalAll ? Math.round((doneAll / totalAll) * 100) : 0;

      // Lịch học từng ngày: rải nội dung của chặng ra theo ngày.
      const dailyPlan = buildDailyPlan({
        vocabCount: vocab.filter((v) => stage.vocabDecks.some((d) => (v.deck || '').includes(d))).length,
        readings: readings.filter((r) => inBands(r.band_level, stage.bands)),
        listenings: listenings.filter((l) => inBands(l.band_level, stage.bands)),
        grammars: grammars.filter((g) => inBands(g.band, stage.bands)),
        writings: writings.filter((w) => inBands(w.band_level, stage.bands)),
        speakings: speakings.filter((s) => inBands(s.band_level, stage.bands)),
      });
      return { ...stage, missions, totalAll, doneAll, pct, dailyPlan };
    });
  }, []);

  if (!stages) return <p><span className="spinner" /> Đang tải lộ trình…</p>;

  // Chặng hiện tại = chặng đầu tiên chưa hoàn thành (gợi ý mềm, không khóa chặng khác).
  const currentIdx = Math.max(0, stages.findIndex((s) => s.pct < 100));
  const overallDone = stages.reduce((a, s) => a + s.doneAll, 0);
  const overallTotal = stages.reduce((a, s) => a + s.totalAll, 0);
  const overallPct = overallTotal ? Math.round((overallDone / overallTotal) * 100) : 0;

  // Việc tiếp theo trong chặng hiện tại: kỹ năng đầu tiên còn dở (total>0, done<total).
  const cur = stages[currentIdx];
  const nextMission = cur?.missions.find((m) => m.total > 0 && m.done < m.total);

  return (
    <>
      <h1 className="page-title">Lộ trình 🗺️</h1>
      <p className="page-sub">Band 3.5 → 5.5 · học lần lượt 4 kỹ năng + từ vựng theo từng chặng</p>

      {/* Tổng quan + việc tiếp theo */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>
              Đang ở {cur?.title} · {cur?.band}
            </div>
            <div className="meta">Hoàn thành toàn lộ trình: {overallPct}% ({overallDone}/{overallTotal} mục)</div>
          </div>
          {nextMission && (
            <button className="btn primary" onClick={() => go(nextMission.skill)}>
              ▶ Tiếp tục: {nextMission.icon} {nextMission.label}
            </button>
          )}
        </div>
        <div className="progress-bar" style={{ marginTop: 14 }}>
          <div style={{ width: `${overallPct}%` }} />
        </div>
      </div>

      {/* Các chặng */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {stages.map((stage, i) => {
          const isCurrent = i === currentIdx;
          const isDone = stage.pct === 100 && stage.totalAll > 0;
          return (
            <div
              key={stage.id}
              className="card"
              style={{
                borderLeft: `4px solid ${isCurrent ? 'var(--primary, #4f7cff)' : isDone ? 'var(--good, #2ecc71)' : 'var(--border, #ddd)'}`,
                opacity: i > currentIdx ? 0.85 : 1,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: 16 }}>{stage.title} · {stage.band}</span>
                    <span className="tag">{stage.name}</span>
                    {isCurrent && <span className="tag" style={{ background: 'var(--primary, #4f7cff)', color: '#fff' }}>● Đang ở đây</span>}
                    {isDone && <span className="tag" style={{ background: 'var(--good, #2ecc71)', color: '#fff' }}>✓ Xong</span>}
                  </div>
                  <div className="meta" style={{ marginTop: 6 }}>{stage.goal}</div>
                </div>
                <div style={{ textAlign: 'right', minWidth: 70 }}>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{stage.pct}%</div>
                  <div className="meta">{stage.doneAll}/{stage.totalAll}</div>
                </div>
              </div>

              <div className="progress-bar" style={{ margin: '12px 0 14px' }}>
                <div style={{ width: `${stage.pct}%` }} />
              </div>

              {/* Mission từng kỹ năng */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                {stage.missions.map((m) => {
                  const empty = m.total === 0;
                  const complete = !empty && m.done >= m.total;
                  return (
                    <button
                      key={m.skill}
                      className="card"
                      onClick={() => go(m.skill)}
                      title={empty ? m.emptyHint : `${m.done}/${m.total} hoàn thành`}
                      style={{
                        textAlign: 'left',
                        cursor: 'pointer',
                        padding: 12,
                        margin: 0,
                        border: `1px solid ${complete ? 'var(--good, #2ecc71)' : 'var(--border, #ddd)'}`,
                        background: empty ? 'transparent' : undefined,
                        opacity: empty ? 0.55 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 18 }}>{m.icon}</span>
                        <span style={{ fontSize: 13 }}>{complete ? '✓' : empty ? '–' : `${m.done}/${m.total}`}</span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 13, marginTop: 4 }}>{m.label}</div>
                      <div className="meta" style={{ fontSize: 11 }}>{empty ? m.emptyHint : complete ? 'Hoàn thành' : 'Đang học'}</div>
                    </button>
                  );
                })}
              </div>

              {/* Lịch học từng ngày */}
              {stage.dailyPlan.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <button
                    className="btn ghost sm"
                    onClick={() => setOpenPlan(openPlan === stage.id ? null : stage.id)}
                  >
                    📅 Lịch học từng ngày ({stage.dailyPlan.length} ngày) {openPlan === stage.id ? '▲' : '▼'}
                  </button>
                  {openPlan === stage.id && (
                    <div
                      style={{
                        marginTop: 10,
                        maxHeight: 420,
                        overflowY: 'auto',
                        border: '1px solid var(--border, #ddd)',
                        borderRadius: 8,
                        padding: 8,
                      }}
                    >
                      {stage.dailyPlan.map((d: PlanDay) => (
                        <div
                          key={d.day}
                          style={{ display: 'flex', gap: 10, padding: '8px 6px', borderBottom: '1px solid var(--border, #eee)' }}
                        >
                          <div style={{ fontWeight: 700, minWidth: 56, fontSize: 13 }}>Ngày {d.day}</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                            {d.items.map((it, k) => (
                              <button
                                key={k}
                                onClick={() => go(it.skill, it.refId)}
                                style={{
                                  textAlign: 'left',
                                  background: 'none',
                                  border: 'none',
                                  cursor: 'pointer',
                                  padding: 0,
                                  fontSize: 13,
                                  color: 'inherit',
                                }}
                                title={`Mở ${it.skill}`}
                              >
                                {it.icon} {it.text}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <p className="meta" style={{ marginTop: 18 }}>
        Gợi ý mềm: bạn nên theo thứ tự chặng, nhưng vẫn bấm vào bất kỳ kỹ năng nào để học tự do.
        Reading/Listening tính "đạt" khi điểm tốt nhất ≥ 60%; Writing/Speaking tính khi đã nộp ≥ 1 lần.
      </p>
    </>
  );
}

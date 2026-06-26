import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { Listening as ListeningType, Question, SubtitleLine } from '../../db/types';
import { logStudy, logExercise } from '../../lib/studyLog';
import BandFilter, { stageOf } from '../../components/BandFilter';

// Khai báo tối giản cho YouTube IFrame API (tránh phụ thuộc @types/youtube)
declare global {
  interface Window {
    YT: { Player: new (el: HTMLElement | string, opts: YTOpts) => YTPlayer };
    onYouTubeIframeAPIReady: () => void;
  }
}
interface YTOpts {
  videoId?: string;
  playerVars?: Record<string, unknown>;
  events?: { onReady?: (e: { target: YTPlayer }) => void };
}
interface YTPlayer { getCurrentTime(): number; destroy(): void }

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/[.,!?;:]/g, '');
}

function extractVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}

export default function Listening({ openId }: { openId?: string }) {
  const list = useLiveQuery(() => db.listening.toArray(), []);
  const [active, setActive] = useState<ListeningType | null>(null);
  const [manualLink, setManualLink] = useState('');
  const [manualId, setManualId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState(false);
  const [band, setBand] = useState<number | null>(null);
  const [showSub, setShowSub] = useState(false);
  const [showIpa, setShowIpa] = useState(false);
  const [showVi, setShowVi] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);

  const ytPlayer = useRef<YTPlayer | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const resetState = () => {
    setAnswers({});
    setGraded(false);
    setShowSub(false);
    setShowIpa(false);
    setShowVi(true);
    setCurrentTime(0);
  };

  useEffect(() => {
    if (!openId || !list) return;
    const found = list.find((l) => l.id === openId);
    if (found) { setActive(found); resetState(); }
  }, [openId, list]);

  // Khởi tạo/huỷ YT player khi video thay đổi
  useEffect(() => {
    if (!active) return;
    setCurrentTime(0);

    const cleanup = () => {
      if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
      ytPlayer.current?.destroy();
      ytPlayer.current = null;
    };

    const createPlayer = () => {
      cleanup();
      const el = document.getElementById('yt-player-target');
      if (!el) return;
      ytPlayer.current = new window.YT.Player(el, {
        videoId: active.video_id,
        playerVars: { rel: 0, modestbranding: 1 },
        events: {
          onReady: () => {
            timerRef.current = setInterval(() => {
              const t = ytPlayer.current?.getCurrentTime() ?? 0;
              setCurrentTime(t);
            }, 250);
          },
        },
      });
    };

    if (window.YT?.Player) {
      createPlayer();
    } else {
      window.onYouTubeIframeAPIReady = createPlayer;
      if (!document.getElementById('yt-iframe-api')) {
        const s = document.createElement('script');
        s.id = 'yt-iframe-api';
        s.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(s);
      }
    }

    return cleanup;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.video_id]);

  if (!list) return <p><span className="spinner" /> Đang tải…</p>;

  if (active) {
    const score = active.questions.filter((q) => normalize(answers[q.id] ?? '') === normalize(q.answer)).length;
    return (
      <>
        <button className="btn ghost sm" onClick={() => { setActive(null); resetState(); }}>← Danh sách</button>
        <h1 className="page-title" style={{ marginTop: 12 }}>{active.title ?? 'Listening'}</h1>
        {/* key=video_id để React tạo DOM mới mỗi khi đổi video, tránh xung đột với YT.Player */}
        <div key={active.video_id} className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
          <div style={{ position: 'relative', paddingTop: '56.25%' }}>
            <div
              id="yt-player-target"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
            />
          </div>
        </div>
        <SubtitlePanel
          active={active} show={showSub} showIpa={showIpa} showVi={showVi} currentTime={currentTime}
          onToggleSub={() => setShowSub((s) => !s)}
          onToggleIpa={() => setShowIpa((s) => !s)}
          onToggleVi={() => setShowVi((s) => !s)}
        />
        {graded && <div className="banner">Kết quả: <b>{score}/{active.questions.length}</b> câu đúng.</div>}
        {active.questions.map((q, i) => (
          <ListenQ key={q.id} q={q} n={i + 1} value={answers[q.id] ?? ''} graded={graded}
            onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
        ))}
        {active.questions.length > 0 && (graded ? (
          <button className="btn" onClick={() => { setAnswers({}); setGraded(false); }}>Làm lại</button>
        ) : (
          <button
            className="btn primary"
            onClick={() => {
              setGraded(true);
              void logStudy('listening', active.questions.length, 6);
              void logExercise('listening', active.id, active.title ?? active.video_id, score, active.questions.length);
            }}
          >Nộp & chấm</button>
        ))}
      </>
    );
  }

  return (
    <>
      <h1 className="page-title">Listening</h1>
      <p className="page-sub">Video thật từ YouTube · không bao giờ tự chế link</p>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3 style={{ marginTop: 0 }}>Dán link YouTube</h3>
        <p className="meta">Nghe nhanh một video bất kỳ. (Sinh câu hỏi tự động cần chạy pipeline <code>npm run gen:listening</code>.)</p>
        <div className="toolbar">
          <input className="gap-input" placeholder="https://youtube.com/watch?v=…" value={manualLink}
            onChange={(e) => setManualLink(e.target.value)} />
          <button className="btn primary" onClick={() => setManualId(extractVideoId(manualLink))}>Nhúng</button>
        </div>
        {manualLink && !extractVideoId(manualLink) && <div className="banner warn">Link không hợp lệ.</div>}
        {manualId && (
          <div style={{ position: 'relative', paddingTop: '56.25%', marginTop: 12 }}>
            <iframe
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, borderRadius: 8 }}
              src={`https://www.youtube.com/embed/${manualId}`}
              title="manual"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </div>
        )}
      </div>

      <h3>Kho video có câu hỏi ({list.length})</h3>
      {list.length === 0 ? (
        <div className="card empty">
          <p>Kho còn trống.</p>
          <p>Chạy <code>npm run gen:listening</code> (cần YOUTUBE_API_KEY) để build kho video thật kèm câu hỏi.</p>
        </div>
      ) : (() => {
        const sorted = [...list].sort((a, b) => (a.band_level ?? 99) - (b.band_level ?? 99));
        const shown = band === null ? sorted : sorted.filter((l) => l.band_level === band);
        return (
          <>
            <BandFilter bands={list.flatMap((l) => (l.band_level ? [l.band_level] : []))} value={band} onChange={setBand} />
            {shown.map((l) => (
              <div key={l.id} className="list-item" onClick={() => { setActive(l); resetState(); }}>
                <img
                  src={`https://i.ytimg.com/vi/${l.video_id}/mqdefault.jpg`}
                  alt=""
                  loading="lazy"
                  width={104}
                  height={58}
                  style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0, background: '#e5e7eb' }}
                />
                <div>
                  <div style={{ fontWeight: 600 }}>{l.title ?? l.video_id}</div>
                  <div className="meta">
                    {l.band_level ? `band ${l.band_level} · ${stageOf(l.band_level)} · ` : ''}
                    {l.questions.length} câu · {l.source === 'curated' ? 'kho' : 'thủ công'}
                    {l.lines?.some((ln) => typeof ln.start === 'number') ? ' · ⏱ trôi' : ''}
                  </div>
                </div>
                <span className="btn sm" style={{ marginLeft: 'auto' }}>Học →</span>
              </div>
            ))}
          </>
        );
      })()}
    </>
  );
}

function splitSentences(t: string): string[] {
  return t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

function SubtitlePanel({
  active, show, showIpa, showVi, currentTime, onToggleSub, onToggleIpa, onToggleVi,
}: {
  active: ListeningType; show: boolean; showIpa: boolean; showVi: boolean; currentTime: number;
  onToggleSub: () => void; onToggleIpa: () => void; onToggleVi: () => void;
}) {
  const lines: SubtitleLine[] = active.lines?.length
    ? active.lines
    : splitSentences(active.transcript).map((en) => ({ en }));
  if (!lines.length) return null;

  const hasIpa = lines.some((l) => l.ipa);
  const hasVi = lines.some((l) => l.vi);
  const hasTimestamps = lines.some((l) => typeof l.start === 'number');

  // Dòng đang phát: dòng cuối cùng có start <= currentTime
  let activeIdx = -1;
  if (hasTimestamps && currentTime > 0) {
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].start;
      if (typeof s === 'number' && s <= currentTime) activeIdx = i;
      else if (typeof s === 'number' && s > currentTime) break;
    }
  }

  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const userScrolling = useRef(false);
  const scrollResumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Khi user kéo tay: tạm dừng auto-scroll 3 giây rồi tự bật lại
  const onUserScroll = () => {
    userScrolling.current = true;
    if (scrollResumeTimer.current) clearTimeout(scrollResumeTimer.current);
    scrollResumeTimer.current = setTimeout(() => { userScrolling.current = false; }, 3000);
  };

  useEffect(() => {
    if (show && activeIdx >= 0 && !userScrolling.current) {
      lineRefs.current[activeIdx]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeIdx, show]);

  const btnStyle = (isOn: boolean): React.CSSProperties => ({
    padding: '4px 12px', borderRadius: 999, fontSize: 13, fontWeight: 500, cursor: 'pointer', border: '1px solid',
    borderColor: isOn ? 'var(--primary, #4f7cff)' : 'var(--border, #ddd)',
    background: isOn ? 'var(--primary, #4f7cff)' : 'transparent',
    color: isOn ? '#fff' : 'var(--text-dim, #888)',
    transition: 'all 0.12s',
  });

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button style={btnStyle(show)} onClick={onToggleSub}>EN</button>
        {hasIpa && <button style={btnStyle(show && showIpa)} onClick={onToggleIpa} disabled={!show}>/ipa/</button>}
        {hasVi && <button style={btnStyle(show && showVi)} onClick={onToggleVi} disabled={!show}>Nghĩa</button>}
        {!show && <span className="meta" style={{ marginLeft: 4 }}>Nghe trước, bấm EN để hiện phụ đề</span>}
        {show && hasTimestamps && (
          <span className="meta" style={{ marginLeft: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
            ⏱ trôi theo video
            <button
              style={{ ...btnStyle(false), padding: '2px 8px', fontSize: 11 }}
              onClick={() => { userScrolling.current = false; lineRefs.current[activeIdx]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }}
            >↩ về hiện tại</button>
          </span>
        )}
      </div>
      {show && (
        <div ref={scrollContainerRef} onScroll={onUserScroll}
          style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 360, overflowY: 'auto' }}>
          {lines.map((l, i) => {
            const isActive = i === activeIdx;
            return (
              <div
                key={i}
                ref={(el) => { lineRefs.current[i] = el; }}
                style={{
                  paddingBottom: 8, paddingLeft: 8,
                  borderLeft: isActive ? '3px solid var(--primary, #4f7cff)' : '3px solid transparent',
                  borderBottom: '1px solid var(--border, #eee)',
                  opacity: activeIdx >= 0 && !isActive ? 0.45 : 1,
                  background: isActive ? 'var(--hover, rgba(79,124,255,0.07))' : 'transparent',
                  borderRadius: 4,
                  transition: 'opacity 0.2s, border-color 0.15s, background 0.15s',
                }}
              >
                <div style={{ fontSize: 15, lineHeight: 1.55, fontWeight: isActive ? 600 : 400 }}>{l.en}</div>
                {showIpa && l.ipa && <div className="meta" style={{ fontStyle: 'italic', opacity: 0.8 }}>{l.ipa}</div>}
                {showVi && l.vi && <div className="meta" style={{ color: 'var(--primary, #4f7cff)' }}>{l.vi}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ListenQ({ q, n, value, graded, onChange }: {
  q: Question; n: number; value: string; graded: boolean; onChange: (v: string) => void;
}) {
  const correct = normalize(value) === normalize(q.answer);
  return (
    <div className="q">
      <div className="qtext">{n}. {q.text}</div>
      {q.options ? q.options.map((opt) => {
        let cls = 'opt';
        if (value === opt) cls += ' selected';
        if (graded && opt === q.answer) cls = 'opt correct';
        if (graded && value === opt && opt !== q.answer) cls = 'opt wrong';
        return (
          <label key={opt} className={cls}>
            <input type="radio" name={q.id} checked={value === opt} disabled={graded}
              onChange={() => onChange(opt)} style={{ marginRight: 8 }} />
            {opt}
          </label>
        );
      }) : (
        <input className="gap-input" value={value} disabled={graded}
          onChange={(e) => onChange(e.target.value)} placeholder="Điền…" />
      )}
      {graded && <div className="explain">{!correct && <div>Đáp án: <b>{q.answer}</b></div>}{q.explanation}</div>}
    </div>
  );
}

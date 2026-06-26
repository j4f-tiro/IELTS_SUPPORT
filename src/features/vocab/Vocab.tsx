import { useCallback, useEffect, useMemo, useState } from 'react';
import { db } from '../../db/db';
import { ensureVocab } from '../../db/seed';
import { review, preview, RATING_LABELS, stateId, newCard } from '../../db/srs';
import type { Grade } from '../../db/srs';
import type { Vocab as VocabType, SrsState } from '../../db/types';
import { logStudy } from '../../lib/studyLog';
import DeckBrowser from './DeckBrowser';
import VocabList from './VocabList';

interface Queued {
  vocab: VocabType;
  state: SrsState;
}

// Trình phát dùng chung: bấm loa liên tục KHÔNG bị chồng tiếng vì luôn dừng
// âm đang phát (cả file mp3 lẫn TTS) trước khi phát cái mới.
let currentAudio: HTMLAudioElement | null = null;

function stopAudio() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.currentTime = 0;
    currentAudio = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

// Phát âm: ưu tiên file mp3 (offline) → fallback Web Speech API.
function playAudio(text: string, audioUrl?: string) {
  stopAudio();
  if (audioUrl) {
    const audio = new Audio(audioUrl);
    currentAudio = audio;
    audio.addEventListener('ended', () => { if (currentAudio === audio) currentAudio = null; });
    audio.play().catch((e) => console.error('Audio play failed', e));
    return;
  }
  if (!('speechSynthesis' in window)) return;
  const ut = new SpeechSynthesisUtterance(text);
  ut.lang = 'en-US';
  ut.rate = 0.9;
  window.speechSynthesis.speak(ut);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Regex bắt từ mục tiêu kể cả dạng biến cách đơn giản (mitigate → mitigated/mitigating).
function wordRe(word: string): RegExp {
  return new RegExp(`(${escapeRe(word)}[a-z]*)`, 'gi');
}

// Mặt trước: thay từ mục tiêu bằng ô trống để người học gợi nhớ (kiểu cloze).
function clozeWord(text: string, word: string): string {
  return text.replace(wordRe(word), '<span class="vc-blank">[ … ]</span>');
}

// Mặt sau: tô đậm từ mục tiêu trong câu ví dụ.
function highlightWord(text: string, word: string): string {
  return text.replace(wordRe(word), '<strong>$1</strong>');
}

// Tách câu ví dụ quanh lần xuất hiện ĐẦU của từ để chèn ô gõ inline.
// Các lần sau (nếu có) được khoá lại để khỏi lộ đáp án.
function splitCloze(text: string, word: string): { before: string; surface: string; after: string } | null {
  const re = wordRe(word);
  const m = re.exec(text);
  if (!m) return null;
  return {
    before: text.slice(0, m.index),
    surface: m[0],
    after: clozeWord(text.slice(m.index + m[0].length), word),
  };
}

// Chuẩn hoá đáp án để so khớp: thường hoá, bỏ khoảng trắng + dấu câu hai đầu.
function normAns(s: string): string {
  return s.toLowerCase().trim().replace(/^[^a-z]+|[^a-z]+$/g, '');
}

// Định dạng khoảng cách lịch ôn tiếp theo cho nhãn nút (vd "10m", "1d", "4d").
function fmtInterval(due: Date, now = new Date()): string {
  const mins = Math.round((due.getTime() - now.getTime()) / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

type View = 'decks' | 'study' | 'list';

export default function Vocab() {
  const [view, setView] = useState<View>('decks');
  const [studyDeck, setStudyDeck] = useState<string | null>(null);

  // Tải vocab (4.4MB) theo yêu cầu khi mở tab này. Idempotent, các lần sau trả về ngay.
  useEffect(() => { void ensureVocab(); }, []);

  const handleStudy = (deck: string) => {
    setStudyDeck(deck);
    setView('study');
  };

  const handleBack = () => {
    setStudyDeck(null);
    setView('decks');
  };

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        {view !== 'decks' && (
          <h1 className="page-title" style={{ marginBottom: 0 }}>
            {view === 'study' && studyDeck ? (studyDeck === '__all__' ? '📚 Tổng hợp' : `📚 ${studyDeck}`) : 'Từ vựng'}
          </h1>
        )}
        <div className="segmented" style={view === 'decks' ? { marginLeft: 'auto' } : {}}>
          <button className={view === 'decks' ? 'active' : ''} onClick={handleBack}>🗂️ Deck</button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}>📋 Danh sách</button>
        </div>
      </div>
      {view !== 'decks' && <div style={{ height: 16 }} />}

      {view === 'decks' && <DeckBrowser onStudy={handleStudy} />}
      {view === 'study' && studyDeck && <StudyMode deck={studyDeck} onFinish={handleBack} />}
      {view === 'list' && <VocabList />}
    </>
  );
}

function StudyMode({ deck, onFinish }: { deck: string; onFinish: () => void }) {
  const [queue, setQueue] = useState<Queued[]>([]);
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [loading, setLoading] = useState(true);
  const [done, setDone] = useState(0);
  const [sessionStart] = useState(() => Date.now());

  // Build hàng đợi: thẻ tới hạn + thẻ mới (giới hạn theo new_cards_per_day setting).
  const buildQueue = useCallback(async () => {
    setLoading(true);
    const now = new Date();

    // Lấy vocab
    let allVocab = [];
    if (deck === '__all__') {
      allVocab = await db.vocab.toArray();
    } else {
      const rawAll = await db.vocab.toArray();
      allVocab = rawAll.filter(v => {
        const d = v.deck || 'General';
        return d === deck || d.startsWith(deck + '::');
      });
    }
    const deckIds = allVocab.map((v) => v.id);

    // Lấy SRS states
    const states = await db.srs_state.where('item_type').equals('vocab').toArray();
    const byItem = new Map(states.map((s) => [s.item_id, s]));

    let newRemaining = 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (deck === '__all__') {
      // Khi học tổng, tính tổng giới hạn thẻ mới của tất cả các deck
      const settings = await db.deck_settings.toArray();
      const settingsMap = new Map(settings.map((s) => [s.name, s.new_cards_per_day]));
      const decks = [...new Set(allVocab.map((v) => v.deck || 'General'))];
      
      // Group states reviewed today by deck
      const vocabDeckMap = new Map(allVocab.map((v) => [v.id, v.deck || 'General']));
      const newStudiedTodayByDeck = new Map<string, number>();

      for (const s of states) {
        const lr = s.card.last_review;
        if (!lr) continue;
        const reviewDate = new Date(lr);
        if (reviewDate >= today && s.card.reps <= 1) {
          const d = vocabDeckMap.get(s.item_id);
          if (d) {
            newStudiedTodayByDeck.set(d, (newStudiedTodayByDeck.get(d) || 0) + 1);
          }
        }
      }

      for (const d of decks) {
        const newPerDay = settingsMap.get(d) ?? 20;
        const newStudiedToday = newStudiedTodayByDeck.get(d) || 0;
        newRemaining += Math.max(0, newPerDay - newStudiedToday);
      }
    } else {
      const settings = await db.deck_settings.get(deck);
      // Khi học 1 deck (kể cả có subdecks), tạm tính giới hạn theo setting của deck cha
      const newPerDay = settings?.new_cards_per_day ?? 20;

      // Count new cards studied today for this deck (including subdecks if any)
      const deckIdsSet = new Set(deckIds);
      const newStudiedToday = states.filter((s) => {
        if (!deckIdsSet.has(s.item_id)) return false;
        const lr = s.card.last_review;
        if (!lr) return false;
        const reviewDate = new Date(lr);
        return reviewDate >= today && s.card.reps <= 1;
      }).length;

      newRemaining = Math.max(0, newPerDay - newStudiedToday);
    }

    const due: Queued[] = [];
    const fresh: Queued[] = [];
    for (const v of allVocab) {
      const st = byItem.get(v.id);
      if (st) {
        if (new Date(st.card.due) <= now) due.push({ vocab: v, state: st });
      } else {
        // Thẻ mới: card in-memory, chỉ lưu DB khi user đánh giá (review() → put).
        fresh.push({ vocab: v, state: { id: stateId('vocab', v.id), item_type: 'vocab', item_id: v.id, card: newCard() } });
      }
    }
    const newBatch = fresh.slice(0, newRemaining);
    setQueue([...due, ...newBatch]);
    setIdx(0);
    setFlipped(false);
    setLoading(false);
  }, [deck]);

  useEffect(() => {
    void buildQueue();
  }, [buildQueue]);

  const current = queue[idx];
  const previews = useMemo(() => (current ? preview(current.state.card) : null), [current]);

  // Phát âm khi LẬT sang mặt sau. Mặt trước là cloze (ẩn từ) nên không phát để khỏi lộ đáp án.
  useEffect(() => {
    if (current && flipped) {
      playAudio(current.vocab.word, current.vocab.audio_url ? `/audio/${current.vocab.audio_url}` : undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.vocab.id, flipped]);

  const handleRate = useCallback(
    async (rating: Grade) => {
      if (!current) return;
      await review(current.state, rating);
      await logStudy('vocab', 1, 0);
      setDone((d) => d + 1);
      if (idx + 1 < queue.length) {
        setIdx((i) => i + 1);
        setFlipped(false);
      } else {
        const mins = Math.max(1, Math.round((Date.now() - sessionStart) / 60000));
        await logStudy('vocab', 0, mins);
        setQueue([]);
      }
    },
    [current, idx, queue.length, sessionStart],
  );

  // Phím tắt: Space lật, 1-4 đánh giá.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!current) return;
      // Đang gõ đáp án trong ô input → để input tự xử lý, không lật/đánh giá.
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        const r = RATING_LABELS.find((x) => x.key === e.key);
        if (r) void handleRate(r.rating);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, flipped, handleRate]);

  if (loading) return <p><span className="spinner" /> Đang tải thẻ…</p>;

  if (!current) {
    return (
      <div className="card empty">
        <p style={{ fontSize: 22 }}>🎉 Xong phiên hôm nay!</p>
        <p>Bạn đã ôn {done} thẻ trong {deck === '__all__' ? 'tất cả các deck' : <span>deck <strong>{deck}</strong></span>}. Quay lại sau để ôn tiếp theo lịch FSRS.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 12 }}>
          <button className="btn" onClick={() => void buildQueue()}>Học thêm</button>
          <button className="btn primary" onClick={onFinish}>← Về Deck</button>
        </div>
      </div>
    );
  }

  const total = queue.length;

  return (
    <>
      <p className="page-sub">
        Thẻ {idx + 1}/{total} · đã ôn {done} · {deck === '__all__' ? 'Tổng hợp' : deck} · FSRS-6
        <button className="btn ghost sm" style={{ marginLeft: 12 }} onClick={onFinish}>← Deck</button>
      </p>
      <div className="progress-bar"><div style={{ width: `${(idx / total) * 100}%` }} /></div>

      <VocabCard key={current.vocab.id} vocab={current.vocab} flipped={flipped} onFlip={() => setFlipped((f) => !f)} />

      {flipped && previews && (
        <div className="rating-row">
          {RATING_LABELS.map(({ rating, label, key }) => {
            const next = previews[rating].card.due;
            const cls = label === 'Again' ? 'bad' : label === 'Easy' ? 'good' : '';
            return (
              <button key={key} className={`btn rating-btn ${cls}`} onClick={() => void handleRate(rating)}>
                {label}
                <small>{fmtInterval(new Date(next))} · [{key}]</small>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

// Thẻ flashcard rich (tham khảo thiết kế ảnh 2). Mặt trước: câu ví dụ cloze (ẩn từ) để gợi nhớ;
// mặt sau: từ + IPA + definition + nuance + collocations/synonyms/antonyms + word family + dịch VI (gập).
function VocabCard({ vocab, flipped, onFlip }: { vocab: VocabType; flipped: boolean; onFlip: () => void }) {
  const play = (text: string, audioUrl?: string) => playAudio(text, audioUrl);
  const badge = vocab.source_tag || vocab.cefr;
  const hasCollo = (vocab.collocations?.length || vocab.synonyms?.length || vocab.antonyms?.length) ? true : false;
  const hasFamily = (vocab.word_family?.length ?? 0) > 0;

  const parts = useMemo(() => (vocab.example ? splitCloze(vocab.example, vocab.word) : null), [vocab.example, vocab.word]);
  const [typed, setTyped] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const correct = normAns(typed) === normAns(vocab.word) || (!!parts && normAns(typed) === normAns(parts.surface));

  // Gõ đáp án xong (Enter / nút) → lật ra mặt sau để đối chiếu.
  const submitAnswer = () => {
    setSubmitted(true);
    if (!flipped) onFlip();
  };

  // Ô gõ inline trong câu cloze (size co theo độ dài để gọn).
  const answerInput = (
    <input
      className="vc-input"
      value={typed}
      autoFocus
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      placeholder="gõ từ…"
      size={Math.max(8, typed.length + 1, parts ? parts.surface.length : 8)}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); submitAnswer(); }
      }}
    />
  );

  return (
    <div className={`card flash rich ${flipped ? 'is-back' : 'is-front'}`} onClick={(e) => {
      if (!(e.target as HTMLElement).closest('.audio-btn, .vc-vi summary, .vc-answer')) onFlip();
    }}>
      {badge && <div className="vc-badge">{badge}</div>}

      {!flipped ? (
        /* ===== FRONT: gợi nhớ + gõ từ vào chỗ trống ===== */
        <div className="rich-front">
          {vocab.image_url && (
            <div className="flash-image"><img src={vocab.image_url} alt="" /></div>
          )}
          {parts ? (
            <p className="vc-cloze">
              {parts.before}
              <span className="vc-answer">{answerInput}</span>
              <span dangerouslySetInnerHTML={{ __html: parts.after }} />
            </p>
          ) : (
            <>
              <p className="vc-cloze vc-cloze-vi">{vocab.meaning_vi}</p>
              <div className="vc-answer">{answerInput}</div>
            </>
          )}
          <div className="vc-front-hint">
            {vocab.word_class && <span className="word-class">♦ {vocab.word_class}</span>}
            {vocab.ipa && <span className="ipa">{vocab.ipa}</span>}
          </div>
          <div className="vc-answer" style={{ marginTop: 4 }}>
            <button className="btn primary sm" onClick={submitAnswer}>Kiểm tra ↵</button>
          </div>
          <div className="hint">Gõ từ rồi Enter, hoặc bấm Space để xem đáp án</div>
        </div>
      ) : (
        /* ===== BACK: thẻ rich đầy đủ ===== */
        <div className="rich-back">
          {submitted && (
            <div className={`vc-feedback ${correct ? 'ok' : 'no'}`}>
              {correct
                ? '✓ Chính xác!'
                : <>✗ Bạn gõ: <s>{typed.trim() || '(để trống)'}</s> · Đáp án: <strong>{vocab.word}</strong></>}
            </div>
          )}
          {vocab.image_url && (
            <div className="flash-image"><img src={vocab.image_url} alt={vocab.word} /></div>
          )}

          {vocab.example && (
            <p className="vc-example">
              <span dangerouslySetInnerHTML={{ __html: highlightWord(vocab.example, vocab.word) }} />
              <button className="btn ghost sm audio-btn" onClick={() => play(vocab.example!, vocab.audio_example_url ? `/audio/${vocab.audio_example_url}` : undefined)}>🔊</button>
            </p>
          )}

          <div className="vc-headword">
            <span className="vc-word">{vocab.word}</span>
            <button className="btn ghost audio-btn" onClick={() => play(vocab.word, vocab.audio_url ? `/audio/${vocab.audio_url}` : undefined)}>🔊</button>
            {vocab.ipa && <span className="ipa">{vocab.ipa}</span>}
            {vocab.word_class && <span className="vc-pos">({vocab.word_class})</span>}
          </div>

          {vocab.meaning_en && (
            <div className="vc-block vc-def">
              <div className="vc-block-title">DEFINITION</div>
              <div>{vocab.meaning_en}</div>
            </div>
          )}

          {vocab.nuance_vi && (
            <div className="vc-block vc-nuance">
              <div className="vc-block-title">💡 Nuance Note</div>
              <div>{vocab.nuance_vi}</div>
            </div>
          )}

          {(hasCollo || hasFamily) && (
            <div className="vc-cols">
              {hasCollo && (
                <div className="vc-block vc-collo">
                  <div className="vc-block-title">COLLOCATIONS & SYNONYMS</div>
                  {vocab.collocations?.length ? <div><strong>Collocations:</strong> {vocab.collocations.join('; ')}</div> : null}
                  {vocab.synonyms?.length ? <div><strong>Synonyms:</strong> {vocab.synonyms.join(', ')}</div> : null}
                  {vocab.antonyms?.length ? <div className="vc-antonym"><strong>↔ Antonyms:</strong> {vocab.antonyms.join(', ')}</div> : null}
                </div>
              )}
              {hasFamily && (
                <div className="vc-block vc-family">
                  <div className="vc-block-title">WORD FAMILY</div>
                  <ul>
                    {vocab.word_family!.map((f, i) => (
                      <li key={i}><strong>{f.word}</strong> <em>({f.pos})</em>{f.meaning_vi ? `: ${f.meaning_vi}` : ''}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <details className="vc-vi">
            <summary>▾ Dịch nghĩa tiếng Việt</summary>
            <div className="meaning-vi">{vocab.meaning_vi}</div>
            {vocab.structures && vocab.structures.length > 0 && (
              <ul className="structures-list">
                {vocab.structures.map((s, i) => <li key={i}><strong>{s.text}</strong>: {s.meaning}</li>)}
              </ul>
            )}
          </details>

          {vocab.tags && vocab.tags.length > 0 && (
            <div className="flash-tags">{vocab.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
          )}
        </div>
      )}
    </div>
  );
}

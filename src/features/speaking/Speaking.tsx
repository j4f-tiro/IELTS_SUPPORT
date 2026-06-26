import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { SpeakingPrompt, SpeakingFeedback, SpeakingAttempt } from '../../db/types';
import { askLLM, parseJson } from '../../lib/llm';
import { useAIConfig } from '../../lib/useAIConfig';
import { logStudy } from '../../lib/studyLog';
import ApiKeyNotice from '../../components/ApiKeyNotice';
import BandFilter, { stageOf } from '../../components/BandFilter';

const SYSTEM = `Bạn là giám khảo IELTS Speaking KHÓ TÍNH, chấm theo chuẩn thi thật. Dựa trên transcript phần trả lời, chấm 3 mặt và trả về JSON DUY NHẤT. Band 1-9 (.5 được phép). Nhận xét tiếng Việt, cụ thể. KHÔNG chấm phát âm/accent vì chỉ có transcript dạng text.
Ngoài điểm, liệt kê các lỗi grammar/từ vựng cụ thể trong transcript ("corrections"): trích nguyên cụm/câu SAI từ transcript, đề xuất cách nói ĐÚNG, giải thích ngắn lý do (tiếng Việt). Tập trung lỗi quan trọng nhất.

CHẤM GẮT — NGUYÊN TẮC BẮT BUỘC:
- KHÔNG nâng điểm động viên. Phần lớn người mới THỰC SỰ ở band 3-5; cho band 6+ chỉ khi đạt rõ ràng mọi mô tả của band đó.
- KHI PHÂN VÂN giữa hai band → chọn band THẤP HƠN. Không làm tròn LÊN.
- Lỗi grammar cơ bản lặp lại nhiều lần → grammar KHÔNG vượt quá band 4.
- Câu trả lời quá ngắn / chỉ một-hai câu / không triển khai ý → fluency KHÔNG cho quá band 4.
- corrections nên liệt kê ÍT NHẤT 3 lỗi nghiêm trọng nhất nếu transcript có lỗi (band 3-5 hầu như luôn có). Chỉ trả mảng rỗng khi transcript thực sự gần như không lỗi.

Đánh giá fluency dựa trên độ dài, mức triển khai ý và độ lặp trong transcript (không có dữ liệu ngữ âm). Bám mốc band sau:
- Band 3: chỉ nói được từ/cụm rời rạc, hầu như không tạo được câu hoàn chỉnh; vốn từ rất hẹp; câu trả lời cực ngắn.
- Band 4: trả lời được câu đơn ngắn nhưng ý sơ sài & lặp; lỗi grammar cơ bản thường xuyên; chỉ đủ từ cho chủ đề quen thuộc.
- Band 5: duy trì được câu trả lời nhưng còn lặp/triển khai nông; câu đơn là chính, ít câu phức; lỗi thường xuyên.
- Band 6: triển khai ý tương đối đầy đủ; trộn câu đơn-phức; còn lỗi nhưng ít cản trở ý.
- Band 7: ý mạch lạc, triển khai tốt; từ vựng linh hoạt; nhiều câu phức tương đối chính xác.
overall_band = trung bình 3 tiêu chí, làm tròn về .0 hoặc .5 gần nhất; khi rơi đúng giữa thì làm tròn XUỐNG.

Schema:
{"fluency":{"score":number,"comment":string},"lexical":{"score":number,"comment":string},"grammar":{"score":number,"comment":string},"overall_band":number,"corrections":[{"original":string,"suggestion":string,"reason":string}],"summary":string}`;

// Khai báo tối thiểu cho Web Speech API (không có trong lib dom mặc định).
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
};

function getRecognition(): SpeechRecognitionLike | null {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

export default function Speaking({ openId }: { openId?: string }) {
  const { hasLLM, llmOrderLabel } = useAIConfig();
  const prompts = useLiveQuery(() => db.speaking_prompt.toArray(), []);
  const [active, setActive] = useState<SpeakingPrompt | null>(null);
  const [transcript, setTranscript] = useState('');
  const [recording, setRecording] = useState(false);
  const [feedback, setFeedback] = useState<SpeakingFeedback | null>(null);
  const [provider, setProvider] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [band, setBand] = useState<number | null>(null);

  // Deep-link từ Lộ trình: mở thẳng đúng câu hỏi.
  useEffect(() => {
    if (!openId || !prompts) return;
    const found = prompts.find((p) => p.id === openId);
    if (found) { setActive(found); setTranscript(''); setFeedback(null); setError(''); }
  }, [openId, prompts]);
  const history = useLiveQuery(
    () => (active ? db.speaking_attempt.where('prompt_id').equals(active.id).reverse().sortBy('created_at') : Promise.resolve([] as SpeakingAttempt[])),
    [active?.id],
  );
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const supported = typeof window !== 'undefined' && (!!(window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition || !!(window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  useEffect(() => () => recRef.current?.stop(), []);

  const toggleRec = () => {
    if (recording) {
      recRef.current?.stop();
      setRecording(false);
      return;
    }
    const rec = getRecognition();
    if (!rec) return;
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      let txt = '';
      for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript + ' ';
      setTranscript(txt.trim());
    };
    rec.onend = () => setRecording(false);
    recRef.current = rec;
    rec.start();
    setRecording(true);
  };

  const grade = async () => {
    if (!active) return;
    setLoading(true);
    setError('');
    setFeedback(null);
    try {
      const { data: fb, provider: used } = await askLLM<SpeakingFeedback>(SYSTEM, `Câu hỏi (Part ${active.part}): ${active.prompt}\n\nTranscript trả lời:\n${transcript}`, 4096, parseJson<SpeakingFeedback>);
      setProvider(used);
      setFeedback(fb);
      await db.speaking_attempt.add({ prompt_id: active.id, transcript, feedback: fb, created_at: Date.now() });
      await logStudy('speaking', 1, 5);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  if (!prompts) return <p><span className="spinner" /> Đang tải…</p>;

  if (!active) {
    return (
      <>
        <h1 className="page-title">Speaking</h1>
        <p className="page-sub">{prompts.length} câu hỏi · Part 1/2/3</p>
        <BandFilter bands={prompts.flatMap((p) => (p.band_level ? [p.band_level] : []))} value={band} onChange={setBand} />
        {[...prompts]
          .sort((a, b) => (a.band_level ?? 99) - (b.band_level ?? 99))
          .filter((p) => band === null || p.band_level === band)
          .map((p) => (
          <div key={p.id} className="list-item" onClick={() => { setActive(p); setTranscript(''); setFeedback(null); setError(''); }}>
            <span className="tag">Part {p.part}</span>
            <div style={{ flex: 1 }}>
              <div>{p.prompt.slice(0, 110)}{p.prompt.length > 110 ? '…' : ''}</div>
              {p.band_level && <div className="meta">band {p.band_level} · {stageOf(p.band_level)}</div>}
            </div>
            <span className="btn sm">Trả lời →</span>
          </div>
        ))}
      </>
    );
  }

  return (
    <>
      <button className="btn ghost sm" onClick={() => setActive(null)}>← Danh sách câu</button>
      <h1 className="page-title" style={{ marginTop: 12 }}>Part {active.part}</h1>
      <div className="banner warn">⚠️ STT chỉ chuyển giọng nói thành text. Feedback tốt về ý/từ/ngữ pháp; <b>accent/phát âm chỉ tham khảo</b>, không phải chấm phát âm chuẩn.</div>
      <div className="card" style={{ marginBottom: 16 }}>{active.prompt}</div>

      {!supported && <div className="banner warn">Trình duyệt không hỗ trợ Web Speech API. Dùng Chrome/Edge, hoặc gõ transcript thủ công bên dưới.</div>}
      {!hasLLM && <ApiKeyNotice feature="Chấm Speaking" />}

      <div className="toolbar">
        <button className={`btn ${recording ? 'bad' : 'primary'}`} onClick={toggleRec} disabled={!supported}>
          {recording ? '⏹ Dừng ghi' : '🎙 Bắt đầu nói'}
        </button>
        {recording && <span className="meta"><span className="spinner" /> Đang nghe…</span>}
      </div>

      <textarea
        className="editor"
        style={{ minHeight: 160 }}
        placeholder="Transcript sẽ hiện ở đây (có thể sửa tay)…"
        value={transcript}
        onChange={(e) => setTranscript(e.target.value)}
      />
      <div className="toolbar">
        <button className="btn primary" disabled={loading || transcript.trim().length < 5 || !hasLLM} onClick={() => void grade()}>
          {loading ? <><span className="spinner" /> Đang chấm…</> : hasLLM ? `Chấm bằng AI (${llmOrderLabel})` : 'Cần API để chấm'}
        </button>
      </div>

      {error && <div className="banner warn">Lỗi API: {error}</div>}

      {feedback && (
        <div className="card" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 14 }}>
            <h3 style={{ margin: 0 }}>Kết quả{provider && <span className="meta" style={{ fontWeight: 400 }}> · chấm bởi {provider}</span>}</h3>
            <span className="score-pill" style={{ fontSize: 18 }}>Band {feedback.overall_band}</span>
          </div>
          {[
            { k: 'Fluency & Coherence', v: feedback.fluency },
            { k: 'Lexical Resource', v: feedback.lexical },
            { k: 'Grammatical Range', v: feedback.grammar },
          ].map((c) => (
            <div key={c.k} className="crit">
              <h4><span>{c.k}</span><span className="score-pill">{c.v.score}</span></h4>
              <div className="meta">{c.v.comment}</div>
            </div>
          ))}
          {!!feedback.corrections?.length && (
            <>
              <h4 style={{ marginTop: 18 }}>Sửa lỗi cụ thể</h4>
              {feedback.corrections.map((c, i) => (
                <div key={i} className="explain" style={{ marginBottom: 10 }}>
                  <div style={{ color: 'var(--bad)' }}>✗ {c.original}</div>
                  <div style={{ color: 'var(--good)' }}>✓ {c.suggestion}</div>
                  <div className="meta">{c.reason}</div>
                </div>
              ))}
            </>
          )}
          <p style={{ fontStyle: 'italic', marginTop: 12 }}>{feedback.summary}</p>
        </div>
      )}

      {!!history?.length && (
        <div style={{ marginTop: 28 }}>
          <h3>Lịch sử trả lời ({history.length})</h3>
          {history.map((h) => (
            <div key={h.id} className="list-item" style={{ cursor: 'default' }}>
              <span className="score-pill">Band {h.feedback?.overall_band ?? '?'}</span>
              <div className="meta">{new Date(h.created_at).toLocaleString('vi-VN')}</div>
              <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => { setTranscript(h.transcript); setFeedback(h.feedback ?? null); setProvider(''); }}>Xem lại</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

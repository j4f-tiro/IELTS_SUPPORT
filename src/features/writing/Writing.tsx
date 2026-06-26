import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../../db/db';
import type { WritingPrompt, WritingFeedback, WritingSubmission } from '../../db/types';
import { askLLM, parseJson } from '../../lib/llm';
import { useAIConfig } from '../../lib/useAIConfig';
import { logStudy } from '../../lib/studyLog';
import ApiKeyNotice from '../../components/ApiKeyNotice';
import BandFilter, { stageOf } from '../../components/BandFilter';

const SYSTEM = `Bạn là giám khảo IELTS Writing KHÓ TÍNH, chấm theo chuẩn thi thật. Chấm bài theo 4 tiêu chí chính thức và trả về JSON DUY NHẤT, không kèm văn bản khác. Mỗi tiêu chí chấm theo thang band 1-9 (số thập phân .5 được phép). Nhận xét bằng tiếng Việt, ngắn gọn, cụ thể. Sửa lỗi: trích nguyên câu/cụm sai từ bài, đề xuất câu đúng, giải thích ngắn lý do bằng tiếng Việt.

CHẤM GẮT — NGUYÊN TẮC BẮT BUỘC:
- KHÔNG nâng điểm động viên. Đây là chấm chuẩn thi, không phải khen học viên. Phần lớn bài người mới THỰC SỰ ở band 3-5; cho band 6+ chỉ khi bài đạt rõ ràng mọi mô tả của band đó.
- KHI PHÂN VÂN giữa hai band → chọn band THẤP HƠN. Không bao giờ làm tròn LÊN vì "cố gắng tốt".
- Lỗi ngữ pháp/từ vựng cơ bản lặp lại nhiều lần → Grammatical Range và/hoặc Lexical Resource KHÔNG vượt quá band 4, dù ý có hay.
- Bài dưới độ dài tối thiểu (Task 1 < 150 từ, Task 2 < 250 từ) → Task Achievement bị trừ, KHÔNG cho quá band 5.
- corrections BẮT BUỘC liệt kê ÍT NHẤT 3 lỗi nghiêm trọng nhất (nếu bài có lỗi — bài band 3-5 luôn có). Ưu tiên lỗi NGỮ PHÁP GỐC làm sai/khó hiểu câu, không phải lỗi vặt như thiếu linking word.
- overall_band KHÔNG được cao hơn tiêu chí thấp nhất quá 1.0 band.

Bám mốc band sau (áp dụng cho cả 4 tiêu chí):
- Band 3: chỉ tạo được cụm từ rời rạc / câu rập khuôn; lỗi cơ bản dày đặc gây khó hiểu; thường lạc đề hoặc không đáp ứng yêu cầu; quá ngắn.
- Band 4: viết được câu đơn cơ bản nhưng lỗi ngữ pháp & từ vựng RẤT thường xuyên; ý sơ sài, lặp; liên kết yếu (chủ yếu and/but); thường thiếu độ dài tối thiểu.
- Band 5: truyền đạt được ý chính nhưng hạn chế; lỗi xuất hiện thường xuyên, đôi khi gây hiểu nhầm; từ vựng/cấu trúc lặp, ít đa dạng; liên kết máy móc; phát triển ý nông.
- Band 6: đáp ứng đủ yêu cầu, ý rõ ràng dù phát triển chưa đều; có một số câu phức & từ vựng linh hoạt; còn lỗi nhưng ít gây hiểu nhầm.
- Band 7: ý phát triển tốt, mạch lạc; đa dạng cấu trúc & từ vựng khá chính xác; chỉ lỗi lẻ tẻ.
overall_band = trung bình 4 tiêu chí, làm tròn về .0 hoặc .5 gần nhất; khi điểm lẻ rơi đúng giữa thì làm tròn XUỐNG.

Schema JSON:
{
  "task_achievement": {"score": number, "comment": string},
  "coherence_cohesion": {"score": number, "comment": string},
  "lexical_resource": {"score": number, "comment": string},
  "grammatical_range": {"score": number, "comment": string},
  "overall_band": number,
  "corrections": [{"original": string, "suggestion": string, "reason": string}],
  "summary": string
}`;

function countWords(s: string): number {
  return s.trim() ? s.trim().split(/\s+/).length : 0;
}

export default function Writing({ openId }: { openId?: string }) {
  const { hasLLM, llmOrderLabel } = useAIConfig();
  const prompts = useLiveQuery(() => db.writing_prompt.toArray(), []);
  const [active, setActive] = useState<WritingPrompt | null>(null);
  const [text, setText] = useState('');
  const [feedback, setFeedback] = useState<WritingFeedback | null>(null);
  const [provider, setProvider] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Deep-link từ Lộ trình: mở thẳng đúng đề viết.
  useEffect(() => {
    if (!openId || !prompts) return;
    const found = prompts.find((p) => p.id === openId);
    if (found) { setActive(found); setText(''); setFeedback(null); setError(''); }
  }, [openId, prompts]);
  const [band, setBand] = useState<number | null>(null);

  const history = useLiveQuery(
    () => (active ? db.writing_submission.where('prompt_id').equals(active.id).reverse().sortBy('created_at') : Promise.resolve([] as WritingSubmission[])),
    [active?.id],
  );

  if (!prompts) return <p><span className="spinner" /> Đang tải…</p>;

  if (!active) {
    return (
      <>
        <h1 className="page-title">Writing</h1>
        <p className="page-sub">{prompts.length} đề · Task 1 & Task 2 · {hasLLM ? `chấm bằng ${llmOrderLabel}` : 'cần API để chấm'}</p>
        <BandFilter bands={prompts.flatMap((p) => (p.band_level ? [p.band_level] : []))} value={band} onChange={setBand} />
        {[...prompts]
          .sort((a, b) => (a.band_level ?? 99) - (b.band_level ?? 99))
          .filter((p) => band === null || p.band_level === band)
          .map((p) => (
          <div key={p.id} className="list-item" onClick={() => { setActive(p); setText(''); setFeedback(null); setError(''); }}>
            <span className="tag">{p.task_type === 'task1' ? 'Task 1' : 'Task 2'}</span>
            <div style={{ flex: 1 }}>
              <div>{p.prompt.slice(0, 120)}{p.prompt.length > 120 ? '…' : ''}</div>
              {p.band_level && <div className="meta">band {p.band_level} · {stageOf(p.band_level)}</div>}
            </div>
            <span className="btn sm">Viết →</span>
          </div>
        ))}
      </>
    );
  }

  const words = countWords(text);
  const minWords = active.task_type === 'task1' ? 150 : 250;

  const grade = async () => {
    setLoading(true);
    setError('');
    setFeedback(null);
    try {
      const user = `ĐỀ BÀI (${active.task_type}):\n${active.prompt}\n\nBÀI LÀM CỦA HỌC VIÊN:\n${text}`;
      const { data: fb, provider } = await askLLM<WritingFeedback>(SYSTEM, user, 4096, parseJson<WritingFeedback>);
      setProvider(provider);
      setFeedback(fb);
      await db.writing_submission.add({
        prompt_id: active.id,
        task_type: active.task_type,
        text,
        feedback: fb,
        band_estimate: fb.overall_band,
        created_at: Date.now(),
      });
      await logStudy('writing', 1, 20);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button className="btn ghost sm" onClick={() => setActive(null)}>← Danh sách đề</button>
      <h1 className="page-title" style={{ marginTop: 12 }}>{active.task_type === 'task1' ? 'Task 1' : 'Task 2'}</h1>
      <div className="card" style={{ marginBottom: 16 }}>{active.prompt}</div>

      {!hasLLM && <ApiKeyNotice feature="Chấm Writing" />}

      <textarea
        className="editor"
        placeholder="Viết bài của bạn ở đây… (vẫn viết & lưu nháp được khi chưa có API)"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="toolbar">
        <span className="score-pill" style={{ color: words < minWords ? 'var(--warn)' : 'var(--good)' }}>
          {words} từ / tối thiểu {minWords}
        </span>
        <button className="btn primary" disabled={loading || words < 20 || !hasLLM} onClick={() => void grade()}>
          {loading ? <><span className="spinner" /> Đang chấm…</> : hasLLM ? `Nộp & chấm bằng AI (${llmOrderLabel})` : 'Cần API để chấm'}
        </button>
      </div>

      {error && <div className="banner warn">Lỗi gọi API: {error}<br />Kiểm tra key trong <code>.env</code> rồi khởi động lại app.</div>}

      {feedback && (
        <>
          {provider && <p className="meta" style={{ marginTop: 12 }}>Chấm bởi: <b>{provider}</b></p>}
          <FeedbackView fb={feedback} />
        </>
      )}

      {!!history?.length && (
        <div style={{ marginTop: 28 }}>
          <h3>Lịch sử bài ({history.length})</h3>
          {history.map((h) => (
            <div key={h.id} className="list-item" style={{ cursor: 'default' }}>
              <span className="score-pill">Band {h.band_estimate ?? '?'}</span>
              <div className="meta">{new Date(h.created_at).toLocaleString('vi-VN')} · {countWords(h.text)} từ</div>
              <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => { setText(h.text); setFeedback(h.feedback ?? null); }}>Xem lại</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function FeedbackView({ fb }: { fb: WritingFeedback }) {
  const crits = [
    { k: 'Task Achievement', v: fb.task_achievement },
    { k: 'Coherence & Cohesion', v: fb.coherence_cohesion },
    { k: 'Lexical Resource', v: fb.lexical_resource },
    { k: 'Grammatical Range & Accuracy', v: fb.grammatical_range },
  ];
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h3 style={{ margin: 0 }}>Kết quả chấm</h3>
        <span className="score-pill" style={{ fontSize: 18 }}>Overall Band {fb.overall_band}</span>
      </div>
      {crits.map((c) => (
        <div key={c.k} className="crit">
          <h4><span>{c.k}</span><span className="score-pill">{c.v.score}</span></h4>
          <div className="meta">{c.v.comment}</div>
        </div>
      ))}
      {!!fb.corrections?.length && (
        <>
          <h4 style={{ marginTop: 18 }}>Sửa lỗi cụ thể</h4>
          {fb.corrections.map((c, i) => (
            <div key={i} className="explain" style={{ marginBottom: 10 }}>
              <div style={{ color: 'var(--bad)' }}>✗ {c.original}</div>
              <div style={{ color: 'var(--good)' }}>✓ {c.suggestion}</div>
              <div className="meta">{c.reason}</div>
            </div>
          ))}
        </>
      )}
      <p style={{ marginTop: 16, fontStyle: 'italic' }}>{fb.summary}</p>
    </div>
  );
}

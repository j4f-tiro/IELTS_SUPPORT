import type { Card } from 'ts-fsrs';

// Loại item có thể đưa vào SRS. Hiện chỉ vocab, để ngỏ cho reading/listening sau.
export type ItemType = 'vocab';

export type QuestionType = 'tfng' | 'matching' | 'mcq' | 'gap' | 'matching_heading' | 'summary';

export interface Question {
  id: string;
  type: QuestionType;
  text: string;
  options?: string[];
  answer: string; // đáp án đúng (text hoặc key)
  explanation: string;
}

export interface VocabStructure {
  text: string;
  meaning: string;
}

// Một thành viên trong họ từ phái sinh (word family), vd mitigate → mitigation (n).
export interface VocabFamilyMember {
  word: string;
  pos: string;        // viết tắt: n, v, adj, adv…
  meaning_vi?: string;
}

export interface Vocab {
  id: string;
  word: string;
  ipa?: string;
  audio_url?: string;
  audio_example_url?: string;
  meaning_vi: string;
  example?: string;
  tags?: string[];
  deck?: string; // Anki-style deck name, default 'General'

  // Rich flashcard fields
  word_class?: string; // e.g. "tính từ", "danh từ"
  meaning_en?: string; // English definition
  image_url?: string;  // Illustration image
  structures?: VocabStructure[]; // Associated phrases / collocations

  // Rich card v2 (nguồn Oxford 5000 / OPAL — xem thiết kế ảnh tham khảo)
  cefr?: string;                    // mức CEFR: B2, C1…
  source_tag?: string;             // nhãn nguồn hiển thị, vd "OXFORD 5000 C1"
  nuance_vi?: string;              // ghi chú sắc thái / phân biệt với từ gần nghĩa
  collocations?: string[];         // cụm từ đi kèm thường gặp
  synonyms?: string[];             // từ đồng nghĩa
  antonyms?: string[];             // từ trái nghĩa / phản bác
  word_family?: VocabFamilyMember[]; // họ từ phái sinh
}

// Cài đặt cho từng deck (giới hạn thẻ mới/ngày, …)
export interface DeckSettings {
  name: string; // PK = deck name
  new_cards_per_day: number; // mặc định 20
}

// SRS state lưu nguyên các field của ts-fsrs Card + khóa liên kết item.
// id tất định = `${item_type}:${item_id}` → put idempotent, tránh constraint fail.
export interface SrsState {
  id: string;
  item_id: string;
  item_type: ItemType;
  card: Card; // toàn bộ trạng thái FSRS (due, stability, difficulty, ...)
}

export interface Reading {
  id: string;
  title: string;
  passage: string;
  questions: Question[];
  band_level: number;
}

export type WritingTaskType = 'task1' | 'task2';

export interface WritingPrompt {
  id: string;
  task_type: WritingTaskType;
  prompt: string;
  image_url?: string;
  band_level?: number; // band mục tiêu, dùng cho Lộ trình
}

export interface WritingFeedback {
  task_achievement: { score: number; comment: string };
  coherence_cohesion: { score: number; comment: string };
  lexical_resource: { score: number; comment: string };
  grammatical_range: { score: number; comment: string };
  overall_band: number;
  corrections: { original: string; suggestion: string; reason: string }[];
  summary: string;
}

export interface WritingSubmission {
  id?: number;
  prompt_id: string;
  task_type: WritingTaskType;
  text: string;
  feedback?: WritingFeedback;
  band_estimate?: number;
  created_at: number;
}

export interface Listening {
  id: string;
  video_id: string;
  title?: string;
  source: 'curated' | 'manual';
  transcript: string;
  questions: Question[];
  duration_sec?: number;
  band_level?: number;
  // Phụ đề từng câu: en gốc + ipa (ghép từ kho vocab) + vi (dịch pre-gen). Pre-gen ngoài vòng học.
  lines?: SubtitleLine[];
}

export interface SubtitleLine {
  en: string;
  ipa?: string;
  vi?: string;
  start?: number; // giây tính từ đầu video — dùng để sync phụ đề trôi real-time
}

export type SpeakingPart = 1 | 2 | 3;

export interface SpeakingPrompt {
  id: string;
  part: SpeakingPart;
  prompt: string;
  band_level?: number; // band mục tiêu, dùng cho Lộ trình
}

export interface SpeakingFeedback {
  fluency: { score: number; comment: string };
  lexical: { score: number; comment: string };
  grammar: { score: number; comment: string };
  overall_band: number;
  corrections?: { original: string; suggestion: string; reason: string }[]; // optional: bài cũ chưa có
  summary: string;
}

export interface SpeakingAttempt {
  id?: number;
  prompt_id: string;
  transcript: string;
  feedback?: SpeakingFeedback;
  created_at: number;
}

export type Skill = 'vocab' | 'reading' | 'listening' | 'writing' | 'speaking' | 'grammar';

// Ngữ pháp & xây câu cho người mới (band 3.0–3.5). Bài tập tự chấm, không cần AI.
export type GrammarQuestionType = 'mcq' | 'gap' | 'order' | 'build';

export interface GrammarQuestion {
  id: string;
  type: GrammarQuestionType;
  text: string;
  options?: string[]; // cho mcq
  answer: string; // mcq/gap/order: đáp án đúng; build: câu mẫu để tự so sánh
  explanation: string;
}

export interface GrammarLesson {
  id: string;
  title: string; // tiếng Việt
  band: number; // 3 hoặc 3.5
  explain: string; // giải thích ngắn tiếng Việt
  questions: GrammarQuestion[];
}

// Lịch sử một lần làm bài có chấm đúng/sai (Reading, Listening).
export interface ExerciseResult {
  id?: number;
  skill: Skill;
  ref_id: string; // id của reading/listening
  title: string;
  correct: number;
  total: number;
  created_at: number;
}

export interface StudyLog {
  id?: number;
  date: string; // YYYY-MM-DD
  skill: Skill;
  items_done: number;
  minutes: number;
}

// ── AI Provider config ────────────────────────────────────────────────────────

export type AIProviderId = 'claude' | 'openai' | 'deepseek' | 'gemini' | 'groq' | 'ollama';

export interface AIProviderConfig {
  id: AIProviderId;
  label: string;
  enabled: boolean;
  apiKey?: string;
  baseUrl?: string;  // Ollama: http://localhost:11434, hoặc override base URL
  model?: string;    // override model mặc định
  priority: number;  // 0 = ưu tiên cao nhất trong fallback chain
}

export interface AppSetting {
  key: string;
  value: unknown;
}

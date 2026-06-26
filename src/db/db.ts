import Dexie, { type Table } from 'dexie';
import type {
  Vocab,
  SrsState,
  Reading,
  WritingPrompt,
  WritingSubmission,
  Listening,
  SpeakingPrompt,
  SpeakingAttempt,
  StudyLog,
  ExerciseResult,
  DeckSettings,
  GrammarLesson,
  AppSetting,
} from './types';

// IndexedDB qua Dexie. Một store cho mỗi nhóm dữ liệu trong ARCHITECTURE.md.
export class IeltsDB extends Dexie {
  vocab!: Table<Vocab, string>;
  srs_state!: Table<SrsState, string>;
  reading!: Table<Reading, string>;
  writing_prompt!: Table<WritingPrompt, string>;
  writing_submission!: Table<WritingSubmission, number>;
  listening!: Table<Listening, string>;
  speaking_prompt!: Table<SpeakingPrompt, string>;
  speaking_attempt!: Table<SpeakingAttempt, number>;
  study_log!: Table<StudyLog, number>;
  exercise_result!: Table<ExerciseResult, number>;
  deck_settings!: Table<DeckSettings, string>;
  grammar!: Table<GrammarLesson, string>;
  settings!: Table<AppSetting, string>;

  constructor() {
    super('ielts-trainer');
    this.version(1).stores({
      vocab: 'id, word, *tags',
      // PK string tất định `item_type:item_id` → put idempotent (an toàn với StrictMode/double-run).
      // Lọc thẻ tới hạn (due) bằng JS sau khi load theo item_type.
      srs_state: 'id, item_type',
      reading: 'id, band_level',
      writing_prompt: 'id, task_type',
      writing_submission: '++id, prompt_id, created_at',
      listening: 'id, source, band_level',
      speaking_prompt: 'id, part',
      speaking_attempt: '++id, prompt_id, created_at',
      study_log: '++id, date, skill, [date+skill]',
    });
    // v2: thêm lịch sử làm bài có chấm đúng/sai (Reading, Listening).
    this.version(2).stores({
      exercise_result: '++id, skill, ref_id, created_at',
    });
    // v3: Anki-style deck system — thêm index deck trên vocab + bảng cài đặt deck.
    this.version(3).stores({
      vocab: 'id, word, *tags, deck',
      deck_settings: 'name',
    });
    // v4: Ngữ pháp cơ bản cho người mới (band 3.0–3.5).
    this.version(4).stores({
      grammar: 'id, band',
    });
    // v5: Cài đặt app (AI provider keys, model order, ...).
    this.version(5).stores({
      settings: 'key',
    });
  }
}

export const db = new IeltsDB();

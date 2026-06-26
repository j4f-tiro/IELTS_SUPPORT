/**
 * Gộp kho từ vựng cuối cùng vào content/vocab.json:
 *   - GIỮ các deck cũ, NHƯNG bỏ 2 deck "4000 Essential English Words" & "Cambridge Vocabulary for IELTS".
 *   - THÊM các thẻ Oxford 5000 / OPAL đã có nội dung rich (voca-words.json + voca-rich.json).
 * Chỉ thêm thẻ ĐÃ có nội dung rich (ít nhất meaning_vi) — kho lớn dần theo từng đợt gen.
 * Cập nhật content/manifest.json (version + vocab count) để app seed lại.
 *
 * Chạy: node scripts/buildVoca.cjs
 */
const fs = require('fs');
const path = require('path');

// Staging (gen): content/   |   Live (app fetch /content/* → public/content/): public/content/
const CONTENT = path.join(__dirname, '..', 'content');
const PUBLIC = path.join(__dirname, '..', 'public', 'content');
const AUDIO = path.join(__dirname, '..', 'public', 'audio');
const IMG = path.join(__dirname, '..', 'public', 'vocab-img');
const hasAudio = (f) => fs.existsSync(path.join(AUDIO, f)); // gắn audio nếu mp3 đã sinh sẵn
const hasImg = (id) => fs.existsSync(path.join(IMG, `${id}.jpg`)); // gắn ảnh nếu đã tải sẵn
const read = (f) => JSON.parse(fs.readFileSync(path.join(CONTENT, f), 'utf8'));
const readPub = (f) => JSON.parse(fs.readFileSync(path.join(PUBLIC, f), 'utf8'));

const REMOVE_DECKS = ['4000 Essential English Words', 'Cambridge Vocabulary for IELTS'];
const POS_VI = { n: 'danh từ', v: 'động từ', adj: 'tính từ', adv: 'trạng từ', prep: 'giới từ', conj: 'liên từ', pron: 'đại từ', det: 'từ hạn định', number: 'số từ', exclam: 'thán từ' };

function posVi(posArr) {
  if (!posArr || !posArr.length) return undefined;
  return posArr.map((p) => POS_VI[p] || p).join(', ');
}

function sourceTag(m) {
  if (m.kind === 'phrase') return `OPAL ${String(m.register || '').toUpperCase()}`.trim();
  if ((m.sources || []).includes('oxford5000')) return `OXFORD 5000 ${m.cefr || ''}`.trim();
  return 'OPAL ACADEMIC';
}

function tagsOf(m) {
  const t = [];
  if (m.cefr) t.push(m.cefr.toLowerCase());
  if (m.kind === 'phrase') t.push('opal-phrase', m.register);
  for (const s of m.sources || []) t.push(s);
  return t;
}

const current = readPub('vocab.json');
const kept = current.filter((v) => {
  const d = v.deck || '';
  if (REMOVE_DECKS.some((r) => d.includes(r))) return false; // bỏ 2 deck cũ
  if (/^(vc|ph)-/.test(v.id || '')) return false;            // thẻ Oxford/OPAL/cụm: dựng lại từ rich (idempotent)
  return true;
});

const master = read('voca-words.json');
if (fs.existsSync(path.join(CONTENT, 'voca-phrases.json'))) master.push(...read('voca-phrases.json')); // cụm OPAL
const masterById = new Map(master.map((m) => [m.id, m]));

// Rich content gộp từ: voca-rich.json (mẫu ban đầu) + tất cả content/rich/*.json (các đợt gen tay).
let rich = {};
const richPath = path.join(CONTENT, 'voca-rich.json');
if (fs.existsSync(richPath)) Object.assign(rich, JSON.parse(fs.readFileSync(richPath, 'utf8')));
const richDir = path.join(CONTENT, 'rich');
if (fs.existsSync(richDir)) {
  for (const f of fs.readdirSync(richDir).filter((f) => f.endsWith('.json')).sort()) {
    Object.assign(rich, JSON.parse(fs.readFileSync(path.join(richDir, f), 'utf8')));
  }
}

const newCards = [];
let skipped = 0;
for (const [id, r] of Object.entries(rich)) {
  const m = masterById.get(id);
  if (!m) { console.warn(`  ⚠️ rich id không có trong master: ${id}`); continue; }
  if (!r.meaning_vi) { skipped++; continue; } // chưa đủ nội dung để học
  const wordMp3 = `${m.id}.mp3`;
  const exMp3 = `${m.id}-ex.mp3`;
  newCards.push({
    id: m.id,
    word: m.word,
    ipa: r.ipa || '',
    meaning_vi: r.meaning_vi,
    example: r.example,
    audio_url: hasAudio(wordMp3) ? wordMp3 : undefined,
    audio_example_url: r.example && hasAudio(exMp3) ? exMp3 : undefined,
    deck: m.deck,
    cefr: m.cefr || undefined,
    source_tag: sourceTag(m),
    tags: tagsOf(m),
    word_class: r.word_class || posVi(m.pos),
    meaning_en: r.definition_en,
    nuance_vi: r.nuance_vi,
    collocations: r.collocations,
    synonyms: r.synonyms,
    antonyms: r.antonyms,
    word_family: r.word_family,
    image_url: hasImg(m.id) ? `/vocab-img/${m.id}.jpg` : r.image_url,
  });
}

const merged = [...kept, ...newCards];

// Cập nhật manifest (đọc bản LIVE để giữ count các skill khác)
const manifest = readPub('manifest.json');
manifest.version = Date.now();
manifest.vocab = merged.length;

// Ghi cả staging (content/) lẫn live (public/content/) cho khớp
const vocabStr = JSON.stringify(merged);
const manifestStr = JSON.stringify(manifest);
fs.writeFileSync(path.join(CONTENT, 'vocab.json'), vocabStr, 'utf8');
fs.writeFileSync(path.join(PUBLIC, 'vocab.json'), vocabStr, 'utf8');
fs.writeFileSync(path.join(CONTENT, 'manifest.json'), manifestStr, 'utf8');
fs.writeFileSync(path.join(PUBLIC, 'manifest.json'), manifestStr, 'utf8');

const decks = {};
for (const v of merged) decks[v.deck || 'General'] = (decks[v.deck || 'General'] || 0) + 1;

console.log(`kept (deck cũ) = ${kept.length}, rich mới = ${newCards.length}, bỏ (thiếu nội dung) = ${skipped}`);
console.log(`tổng vocab.json = ${merged.length}, manifest.version = ${manifest.version}`);
console.log(`rich pending = ${master.length - Object.keys(rich).length} / ${master.length} từ chưa gen`);

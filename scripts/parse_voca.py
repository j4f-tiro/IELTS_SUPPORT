# -*- coding: utf-8 -*-
"""
Parse Oxford 3000 (A1-B2) + Oxford 5000 (B2-C1) + OPAL academic single-word lists
từ các PDF trong voca/ vào master list: content/voca-words.json.

Mỗi entry: { id, word, pos[], cefr, sources[], deck }. Đây chỉ là KHUNG thẻ.
Ưu tiên deck: oxford5000 (B2/C1) > oxford3000 (A1/A2/B1/B2) > OPAL Academic.
Từ có trong cả oxford3000 lẫn oxford5000 → giữ oxford5000 deck, thêm source oxford3000.

Chạy: python scripts/parse_voca.py
"""
import fitz, json, re, os, unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCA = os.path.join(ROOT, 'voca')

POS = r'(?:n|v|adj|adv|prep|conj|pron|det|number|exclam|linking v|modal v|auxiliary v|indefinite article|definite article)'
# Một dòng từ vựng: <word> <pos>[, <pos>...]  — word có thể chứa khoảng trắng/'-'/'/'
LINE_RE = re.compile(rf"^([a-zA-Z][a-zA-Z'’\-/ ]*?)\s+((?:{POS})\.?(?:\s*,\s*(?:{POS})\.?)*)\s*$")

def clean(raw: str) -> str:
    return unicodedata.normalize('NFKC', raw).replace('’', "'").strip()

def text_of(path: str) -> str:
    doc = fitz.open(path)
    return '\n'.join(p.get_text() for p in doc)

def parse_lines(text: str):
    """Trả về list (word, pos_list)."""
    out = []
    for raw in text.split('\n'):
        line = clean(raw)
        if not line:
            continue
        m = LINE_RE.match(line)
        if not m:
            continue
        word = m.group(1).strip().lower()
        if len(word) < 2 or len(word) > 40:
            continue
        pos = [p.strip().rstrip('.') for p in m.group(2).split(',')]
        out.append((word, pos))
    return out

def slug(word: str) -> str:
    return 'vc-' + re.sub(r"[^a-z0-9]+", '-', word.lower()).strip('-')

# --- Oxford 5000: tách theo marker B2 / C1 ---
def parse_oxford5000():
    text = text_of(os.path.join(VOCA, 'The_Oxford_5000_by_CEFR_level.pdf'))
    level = None
    res = {}
    for raw in text.split('\n'):
        s = clean(raw)
        if s in ('B2', 'C1'):
            level = s
            continue
        for word, pos in parse_lines(s):
            if level and word not in res:
                res[word] = (level, pos)
    return res

# --- Oxford 3000: tách theo marker A1 / A2 / B1 / B2 ---
def parse_oxford3000():
    path = os.path.join(VOCA, 'The_Oxford_3000_by_CEFR_level.pdf')
    if not os.path.exists(path):
        print('  [skip] The_Oxford_3000_by_CEFR_level.pdf not found')
        return {}
    text = text_of(path)
    level = None
    res = {}
    for raw in text.split('\n'):
        s = clean(raw)
        if s in ('A1', 'A2', 'B1', 'B2'):
            level = s
            continue
        for word, pos in parse_lines(s):
            if level and word not in res:
                res[word] = (level, pos)
    return res

def parse_opal(fname, register):
    text = text_of(os.path.join(VOCA, fname))
    res = {}
    for word, pos in parse_lines(text):
        res.setdefault(word, pos)
    return res

oxford5000 = parse_oxford5000()
oxford3000 = parse_oxford3000()
opal_spoken = parse_opal('OPAL_spoken single words.pdf', 'spoken')
opal_written = parse_opal('OPAL_written single words.pdf', 'written')

# --- Gộp dedup theo word ---
words = {}
def add(word, pos, cefr=None, source=None):
    e = words.get(word)
    if not e:
        e = {'word': word, 'pos': list(pos), 'cefr': cefr, 'sources': []}
        words[word] = e
    else:
        for p in pos:
            if p not in e['pos']:
                e['pos'].append(p)
        if cefr and not e['cefr']:
            e['cefr'] = cefr
    if source and source not in e['sources']:
        e['sources'].append(source)

# Thứ tự add = thứ tự ưu tiên: oxford5000 trước → cefr từ 5000 thắng nếu overlap B2
for w, (cefr, pos) in oxford5000.items():
    add(w, pos, cefr=cefr, source='oxford5000')
for w, (cefr, pos) in oxford3000.items():
    add(w, pos, cefr=cefr, source='oxford3000')
for w, pos in opal_spoken.items():
    add(w, pos, source='opal-spoken')
for w, pos in opal_written.items():
    add(w, pos, source='opal-written')

# --- Gán deck: oxford5000 > oxford3000 > OPAL Academic ---
def deck_of(e):
    if 'oxford5000' in e['sources']:
        return f"📕 Oxford 5000 · {e['cefr']}"
    if 'oxford3000' in e['sources']:
        return f"📗 Oxford 3000 · {e['cefr']}"
    return "📘 OPAL · Academic"

out = []
for w in sorted(words):
    e = words[w]
    out.append({
        'id': slug(w),
        'word': w,
        'pos': e['pos'],
        'cefr': e['cefr'],
        'sources': e['sources'],
        'deck': deck_of(e),
    })

os.makedirs(os.path.join(ROOT, 'content'), exist_ok=True)
with open(os.path.join(ROOT, 'content', 'voca-words.json'), 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=0)

# --- Thống kê ---
from collections import Counter
decks = Counter(e['deck'] for e in out)
print(f"oxford5000={len(oxford5000)} oxford3000={len(oxford3000)} opal_spoken={len(opal_spoken)} opal_written={len(opal_written)}")
print(f"merged unique words = {len(out)}")
for d, n in decks.most_common():
    print(f"  {d}: {n}")

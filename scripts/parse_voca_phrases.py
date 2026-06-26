# -*- coding: utf-8 -*-
"""
Parse OPAL phrases (spoken + written) trong voca/ → content/voca-phrases.json.
Mỗi entry: { id, word(=cụm), register, function, deck, sources, kind:'phrase' }.

Xử lý: gộp dòng wrap (bắt đầu '/'), tách biến thể theo '/', gom khoảng trắng,
bỏ mảnh quá ngắn (<2 từ), dedup theo register.
Chạy: python scripts/parse_voca_phrases.py
"""
import fitz, json, os, re, unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCA = os.path.join(ROOT, 'voca')

SKIP = ('Oxford University Press', 'The Oxford Phrasal', 'This list gives', 'guide to the most',
        'Written phrases', 'Spoken phrases')
HEAD_RE = re.compile(r'^\d+\.\s*(.+)$')           # "1.\t Specifying topics…"
PAGE_RE = re.compile(r'^\d+\s*/\s*\d+$')          # "1 / 3"

def clean(s: str) -> str:
    s = unicodedata.normalize('NFKC', s).replace('\xa0', ' ').replace('’', "'")
    return re.sub(r'\s+', ' ', s).strip()

def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')[:48]

def parse(fname, register, deck):
    doc = fitz.open(os.path.join(VOCA, fname))
    raw = '\n'.join(p.get_text() for p in doc).split('\n')
    # gộp dòng wrap '/'
    lines = []
    for l in raw:
        c = clean(l)
        if not c:
            continue
        if c.startswith('/') and lines:
            lines[-1] = lines[-1] + ' ' + c
        else:
            lines.append(c)

    out, seen = [], set()
    func = None
    for l in lines:
        if any(k in l for k in SKIP) or PAGE_RE.match(l):
            continue
        m = HEAD_RE.match(l)
        if m:
            func = clean(m.group(1))
            continue
        if not func:
            continue
        # bỏ phần tuỳ chọn trong ngoặc TRƯỚC rồi mới tách '/', tránh vỡ "(is/are)…"
        l = re.sub(r'\([^)]*\)', ' ', l)
        for part in re.split(r'\s*/\s*', l):
            p = clean(part.replace('(', ' ').replace(')', ' '))  # dọn ngoặc lẻ còn sót
            p = re.sub(r'^[\s.,;:?…]+|[\s.,;:?…]+$', '', p)       # bỏ dấu câu thừa hai đầu
            wc = len(p.split())
            if wc < 2 or wc > 8:          # bỏ mảnh quá ngắn / câu credit dài lạc vào
                continue
            key = p.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append({
                'id': f'ph-{register[0]}-{slug(p)}',
                'word': p,
                'register': register,
                'function': func,
                'deck': deck,
                'sources': [f'opal-{register}-phrase'],
                'kind': 'phrase',
            })
    return out

written = parse('OPAL_written phrases.pdf', 'written', '📒 OPAL Cụm học thuật::Viết (Written)')
spoken = parse('OPAL_spoken phrases.pdf', 'spoken', '📒 OPAL Cụm học thuật::Nói (Spoken)')
allp = written + spoken

with open(os.path.join(ROOT, 'content', 'voca-phrases.json'), 'w', encoding='utf-8') as f:
    json.dump(allp, f, ensure_ascii=False, indent=0)

from collections import Counter
print('written:', len(written), '| spoken:', len(spoken), '| total:', len(allp))
print('functions (written):', len(Counter(p['function'] for p in written)))
print('sample:', json.dumps(allp[:3], ensure_ascii=False))

# -*- coding: utf-8 -*-
"""
Sinh audio mp3 cho các thẻ Oxford 5000 / OPAL bằng edge-tts (miễn phí, không cần key).
Cần mạng LÚC GEN; file mp3 lưu vào public/audio/ nên lúc học nghe được OFFLINE.

Đặt tên tất định: <id>.mp3 (từ) và <id>-ex.mp3 (câu ví dụ) → buildVoca.cjs tự gắn vào thẻ
nếu file tồn tại. Idempotent: bỏ qua file đã có.

Chạy: python scripts/gen_voca_audio.py
"""
import asyncio, json, os, sys
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCAB = os.path.join(ROOT, 'public', 'content', 'vocab.json')
AUDIO = os.path.join(ROOT, 'public', 'audio')
VOICE = 'en-GB-SoniaNeural'  # giọng Anh-Anh, hợp IELTS
CONCURRENCY = 6

os.makedirs(AUDIO, exist_ok=True)

with open(VOCAB, encoding='utf-8') as f:
    cards = json.load(f)

# Chỉ xử lý thẻ mới (id 'vc-…'); thẻ cũ đã có audio Anki riêng.
jobs = []  # (text, filepath)
for c in cards:
    if not c.get('id', '').startswith(('vc-', 'ph-')):
        continue
    word_mp3 = os.path.join(AUDIO, f"{c['id']}.mp3")
    if c.get('word') and not os.path.exists(word_mp3):
        jobs.append((c['word'], word_mp3))
    ex = c.get('example')
    ex_mp3 = os.path.join(AUDIO, f"{c['id']}-ex.mp3")
    if ex and not os.path.exists(ex_mp3):
        jobs.append((ex, ex_mp3))

print(f"Cần sinh {len(jobs)} file audio (voice={VOICE})…")

sem = asyncio.Semaphore(CONCURRENCY)
done = 0

async def one(text, path):
    global done
    async with sem:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, VOICE).save(path)
                done += 1
                if done % 10 == 0 or done == len(jobs):
                    print(f"  {done}/{len(jobs)}")
                return
            except Exception as e:
                if attempt == 2:
                    print(f"  ⚠️ lỗi {os.path.basename(path)}: {e}", file=sys.stderr)
                else:
                    await asyncio.sleep(1.5)

async def main():
    await asyncio.gather(*(one(t, p) for t, p in jobs))

if jobs:
    asyncio.run(main())
print(f"Xong. {done}/{len(jobs)} file đã lưu vào public/audio/")

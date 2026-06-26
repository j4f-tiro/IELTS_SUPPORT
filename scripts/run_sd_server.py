"""
Watchdog: chạy sd_server.py và TỰ KHỞI ĐỘNG LẠI khi nó thoát.
Lý do: CUDA illegal memory access trên Blackwell sm_120 làm hỏng context cả
tiến trình — không cứu được in-process. Server tự os._exit(3) khi gặp lỗi đó;
watchdog này load lại model sạch (~25s) rồi chạy tiếp. Gen client resume-safe
nên các từ lỗi sẽ được thử lại ở vòng sau.

Chạy: python scripts/run_sd_server.py
Dừng: đóng cửa sổ / Ctrl-C.
"""
import subprocess
import sys
import time
import os

# Windows mặc định cp1252 → tiếng Việt trong print làm crash. Ép UTF-8.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(HERE, "sd_server.py")
PY = sys.executable

restarts = 0
while True:
    print(f"[watchdog] Khởi động sd_server.py (lần restart #{restarts})", flush=True)
    t0 = time.time()
    proc = subprocess.run([PY, SERVER])
    alive = time.time() - t0
    code = proc.returncode
    # Ctrl-C / dừng chủ động → thoát hẳn.
    if code in (0, -2) or (code is not None and code < 0 and code != -3):
        print(f"[watchdog] Server thoát code={code} sau {alive:.0f}s — KHÔNG restart.", flush=True)
        break
    restarts += 1
    print(f"[watchdog] Server chết (code={code}) sau {alive:.0f}s — restart sau 3s...", flush=True)
    time.sleep(3)

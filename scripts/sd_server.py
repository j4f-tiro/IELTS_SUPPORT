"""
Local Stable Diffusion server cho vocab image generation.
Chạy: python scripts/sd_server.py  (nên qua watchdog: python scripts/run_sd_server.py)
API:  POST http://localhost:7861/generate  { "prompt": "...", "width": 768, "height": 576 }
      GET  http://localhost:7861/health

Model chọn qua env SD_MODEL (mặc định RealVisXL V5.0 Lightning — SDXL, ảnh thực đẹp,
6 bước nhanh, vừa 8GB nhờ CPU offload). Đổi về SD1.5: set SD_MODEL=runwayml/stable-diffusion-v1-5
"""
import io
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import torch
from diffusers import (
    StableDiffusionPipeline,
    StableDiffusionXLPipeline,
    DPMSolverMultistepScheduler,
)

# Windows mặc định cp1252 → tiếng Việt trong print làm crash. Ép UTF-8.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

PORT = 7861
MODEL_ID = os.environ.get("SD_MODEL", "SG161222/RealVisXL_V5.0_Lightning")
IS_SDXL = "XL" in MODEL_ID.upper()
IS_LIGHTNING = "lightning" in MODEL_ID.lower()
# Lightning chỉ cần 4-6 bước, CFG thấp. Bản thường/SD1.5 cần nhiều bước + CFG cao.
STEPS = 6 if IS_LIGHTNING else (30 if IS_SDXL else 20)
GUIDANCE = 1.5 if IS_LIGHTNING else 7.0
# Kích thước mặc định: SDXL hợp 768+; SD1.5 hợp 512.
DEF_W, DEF_H = (768, 576) if IS_SDXL else (512, 384)

pipe = None

def load_model():
    global pipe
    print(f"[SD] Loading {MODEL_ID} (SDXL={IS_SDXL}, steps={STEPS})...", flush=True)
    t0 = time.time()
    if IS_SDXL:
        pipe = StableDiffusionXLPipeline.from_pretrained(
            MODEL_ID,
            torch_dtype=torch.float16,
            use_safetensors=True,
            add_watermarker=False,
        )
        # SDE Karras: realism tốt nhất cho RealVisXL Lightning.
        pipe.scheduler = DPMSolverMultistepScheduler.from_config(
            pipe.scheduler.config, use_karras_sigmas=True, algorithm_type="sde-dpmsolver++"
        )
        # 8GB chật cho SDXL nếu để cả pipeline resident → CPU offload: chỉ nạp
        # component đang chạy lên GPU, tuần tự. Chậm hơn ~2-3s nhưng KHÔNG OOM.
        pipe.enable_model_cpu_offload()
        pipe.enable_vae_tiling()
    else:
        pipe = StableDiffusionPipeline.from_pretrained(
            MODEL_ID, torch_dtype=torch.float16,
            safety_checker=None, requires_safety_checker=False,
        )
        pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config)
        pipe = pipe.to("cuda")
    pipe.set_progress_bar_config(disable=True)
    # KHÔNG enable_attention_slicing: kernel sliced-attention từng gây CUDA illegal
    # memory access trên Blackwell sm_120.
    # KHÔNG torch.compile: inductor cần triton (không có trên Windows) → TritonMissing.
    print(f"[SD] Model ready ({time.time()-t0:.1f}s). Listening on :{PORT}", flush=True)

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # tắt access log verbose

    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"status": "ok", "model": MODEL_ID, "cuda": torch.cuda.is_available()})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/generate":
            self._json(404, {"error": "not found"}); return
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length))
        prompt = body.get("prompt", "")
        negative = body.get("negative_prompt", "") or None
        width  = int(body.get("width", DEF_W))
        height = int(body.get("height", DEF_H))
        steps  = int(body.get("steps", STEPS))

        if not prompt:
            self._json(400, {"error": "prompt required"}); return

        t0 = time.time()
        try:
            with torch.inference_mode():
                result = pipe(
                    prompt,
                    negative_prompt=negative,
                    width=width,
                    height=height,
                    num_inference_steps=steps,
                    guidance_scale=GUIDANCE,
                )
            image = result.images[0]
        except Exception as e:
            msg = str(e)
            print(f"[SD] LỖI gen: {msg[:120]}", flush=True)
            self._json(500, {"error": msg[:200]})
            # CUDA illegal access làm hỏng context cả tiến trình → không cứu được.
            # Thoát để watchdog (run_sd_server.py) khởi động lại sạch.
            if "CUDA" in msg or "illegal memory" in msg or "device-side assert" in msg:
                print("[SD] CUDA context hỏng — thoát để watchdog restart.", flush=True)
                os._exit(3)
            return

        buf = io.BytesIO()
        image.save(buf, format="JPEG", quality=90)
        data = buf.getvalue()

        elapsed = time.time() - t0
        print(f"[SD] {elapsed:.1f}s  {prompt[:60]}", flush=True)

        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

if __name__ == "__main__":
    load_model()
    server = HTTPServer(("127.0.0.1", PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[SD] Server stopped.")

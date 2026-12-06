"""Loopback-only speech service called by the existing Toil audio proxy."""
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading
import time
import wave

from engine import DEFAULT_MODEL, Engine, read_wav

MAX_BYTES = 16_000 * 2 * 15 + 128


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--architecture", choices=("wav2vec2", "crnn"), default="wav2vec2")
    parser.add_argument("--device", choices=("auto", "cpu", "mps", "cuda"), default="auto")
    args = parser.parse_args()
    engine = None
    error = "Loading local speech model."
    inference = threading.Lock()

    def load():
        nonlocal engine, error
        try:
            engine = Engine(args.model, args.architecture, args.device)
            error = ""
            print(f"Local speech ready: {engine.model_name} ({engine.device})", flush=True)
        except Exception as exc:
            error = str(exc) if isinstance(exc, (FileNotFoundError, RuntimeError)) else type(exc).__name__
            print(f"Local speech unavailable: {error}", flush=True)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(20)

        def log_message(self, *_args):
            pass

        def reply(self, status, payload):
            data = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            if self.path != "/health":
                self.reply(404, {"error": "Not found"})
                return
            active = engine
            self.reply(200, {"ready": active is not None, "model": active.model_name if active else None,
                             "device": str(active.device) if active else None, "error": error or None})

        def do_POST(self):
            if self.path != "/transcribe" or self.headers.get("Origin"):
                self.reply(403, {"error": "Local proxy only."})
                return
            if engine is None:
                self.reply(503, {"error": "Local speech model is not ready."})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if self.headers.get("Content-Type") != "audio/wav" or not 44 <= length <= MAX_BYTES:
                    raise ValueError("Expected a bounded PCM WAV.")
                data = self.rfile.read(length)
                if len(data) != length:
                    raise ValueError("Incomplete audio.")
                samples = read_wav(data)
            except (ValueError, EOFError, wave.Error, OSError):
                self.reply(400, {"error": "Invalid mono 16 kHz PCM WAV."})
                return
            if not inference.acquire(timeout=15):
                self.reply(503, {"error": "Local recognizer is busy."})
                return
            started = time.perf_counter()
            try:
                text = engine.transcribe(samples)
                self.reply(200, {"text": text, "device": str(engine.device),
                                 "durationMs": round((time.perf_counter() - started) * 1000)})
            except Exception as exc:
                print(f"Speech inference failed: {type(exc).__name__}", flush=True)
                self.reply(500, {"error": "Local speech inference failed."})
            finally:
                inference.release()

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    threading.Thread(target=load, daemon=True).start()
    print(f"Local speech service listening on http://127.0.0.1:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()

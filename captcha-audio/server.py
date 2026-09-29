"""Local speech transcription. Receives audio bytes only; no browser credentials."""
import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_AUDIO_BYTES = 4 * 1024 * 1024


def transcribe(audio, model, recognizer_factory):
    pcm = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "pipe", "-i", "pipe:0",
         "-t", "45", "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1"],
        input=audio, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, check=True,
    ).stdout
    if not pcm:
        raise ValueError("empty audio")
    recognizer = recognizer_factory(model, 16000)
    words = []
    for offset in range(0, len(pcm), 8000):
        if recognizer.AcceptWaveform(pcm[offset:offset + 8000]):
            words.append(json.loads(recognizer.Result()).get("text", ""))
    words.append(json.loads(recognizer.FinalResult()).get("text", ""))
    text = " ".join(filter(None, words)).strip()
    if not text or len(text) > 500:
        raise ValueError("no speech")
    return text


def create_handler(transcriber):
    slot = threading.BoundedSemaphore(1)

    class Handler(BaseHTTPRequestHandler):
        def setup(self):
            super().setup()
            self.connection.settimeout(30)

        def log_message(self, *_args):
            pass

        def reply(self, status, payload):
            raw = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            self.reply(200 if self.path == "/health" else 404,
                       {"status": "ok"} if self.path == "/health" else {"error": "not_found"})

        def do_POST(self):
            if self.path != "/transcribe":
                return self.reply(404, {"error": "not_found"})
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self.reply(400, {"error": "invalid_length"})
            if size <= 0 or size > MAX_AUDIO_BYTES or self.headers.get("Transfer-Encoding"):
                return self.reply(413, {"error": "invalid_audio_size"})
            if not slot.acquire(blocking=False):
                return self.reply(503, {"error": "busy"})
            try:
                audio = self.rfile.read(size)
                if len(audio) != size:
                    return self.reply(400, {"error": "incomplete_audio"})
                text = transcriber(audio)
                return self.reply(200, {"text": text})
            except Exception:
                # No source audio, recognized speech or raw subprocess errors in logs.
                return self.reply(422, {"error": "audio_not_recognized"})
            finally:
                slot.release()

    return Handler


if __name__ == "__main__":
    from vosk import KaldiRecognizer, Model, SetLogLevel
    SetLogLevel(-1)
    model = Model(os.environ.get("VOSK_MODEL_PATH", "/models/vosk-model-small-en-us-0.15"))
    handler = create_handler(lambda audio: transcribe(audio, model, KaldiRecognizer))
    ThreadingHTTPServer(("0.0.0.0", 8080), handler).serve_forever()

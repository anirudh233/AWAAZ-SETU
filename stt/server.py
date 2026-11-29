"""Awaaz Setu speech-to-text service.

Runs an open-source Whisper model (via faster-whisper / CTranslate2) on the local machine and
exposes two endpoints:

  GET  /health                     -> {"status": "loading" | "ready" | "error", "model": ...}
  POST /transcribe?language=hi     -> body is the raw audio recording (webm/ogg/mp4/wav)
                                      returns {"text", "language", "language_probability",
                                               "duration", "seconds"}

No audio leaves the machine. The model is downloaded once into WHISPER_MODEL_DIR (a Docker
volume) and loaded in a background thread, so the service answers /health immediately.
"""

import json
import os
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from faster_whisper import WhisperModel

# large-v3-turbo was the best open model in our tests: 9% character errors on noisy Hindi, Hinglish,
# Tamil and Marathi complaints, ~1.2 GB RAM. 'small' is 3x faster but misspells key words (40%).
MODEL_NAME = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
MODEL_DIR = os.environ.get("WHISPER_MODEL_DIR", "/models")
# 0 = faster-whisper's default (4 threads). 8 threads measured no faster: Whisper always encodes a
# fixed 30 s window, so a clip costs ~8.5 s on 4 CPU cores whatever its length.
CPU_THREADS = int(os.environ.get("WHISPER_THREADS", "0"))
BEAM_SIZE = int(os.environ.get("WHISPER_BEAM_SIZE", "1"))  # greedy decoding keeps CPU latency low
PORT = int(os.environ.get("PORT", "8000"))
MAX_AUDIO_BYTES = 15 * 1024 * 1024  # roughly several minutes of opus audio; complaints are ~30 s

# Languages offered in the app. Anything else falls back to Whisper's own language detection.
SUPPORTED_LANGUAGES = {"hi", "en", "ta", "bn", "mr", "te", "kn", "ml", "gu", "pa", "ur"}

# A short prompt in the speaker's language nudges Whisper towards the words residents actually
# use for civic problems and towards the demo town's landmarks, which it would otherwise misspell.
DOMAIN_PROMPTS = {
    "hi": "हनुमान मंदिर, अस्सी घाट, लंका, गोदौलिया, बीएचयू गेट। सड़क में गड्ढा, पानी, कचरा, नाली, बिजली, स्ट्रीट लाइट।",
    "mr": "हनुमान मंदिर, अस्सी घाट, गोदौलिया। रस्त्यावर खड्डा, पाणी, कचरा, गटार, वीज, पथदिवा।",
    "ta": "அஸ்ஸி காட், லங்கா. சாலையில் குழி, தண்ணீர், குப்பை, கால்வாய், மின்சாரம், தெரு விளக்கு.",
    "bn": "অসি ঘাট, লঙ্কা ক্রসিং। রাস্তায় গর্ত, জল, ময়লা, নর্দমা, বিদ্যুৎ, রাস্তার আলো।",
    "en": "Hanuman Mandir, Assi Ghat, Lanka crossing, Godowlia, BHU gate. Pothole, water supply, garbage, drain, power cut, streetlight.",
}

state = {"status": "loading", "error": None, "model": None, "loaded_in": None}
# One transcription at a time: parallel runs would only fight over the same CPU cores.
transcribe_lock = threading.Lock()


def load_model():
    started = time.time()
    try:
        state["model"] = WhisperModel(
            MODEL_NAME,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            download_root=MODEL_DIR,
            cpu_threads=CPU_THREADS,
        )
        state["loaded_in"] = round(time.time() - started, 1)
        state["status"] = "ready"
        print(f"Whisper model '{MODEL_NAME}' ready in {state['loaded_in']} s", flush=True)
    except Exception as error:  # noqa: BLE001 - report any load failure through /health
        state["status"] = "error"
        state["error"] = str(error)
        print(f"Whisper model '{MODEL_NAME}' failed to load: {error}", flush=True)


def transcribe(audio_path, language):
    language = language if language in SUPPORTED_LANGUAGES else None
    started = time.time()
    with transcribe_lock:
        segments, info = state["model"].transcribe(
            audio_path,
            language=language,
            task="transcribe",
            beam_size=BEAM_SIZE,
            # Silero voice-activity detection drops silence and background noise between words,
            # which also stops Whisper from inventing text during quiet stretches.
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            condition_on_previous_text=False,
            initial_prompt=DOMAIN_PROMPTS.get(language or ""),
            # By default faster-whisper re-decodes uncertain audio at rising temperatures. On CPU
            # that turned 4 s clips into 40-96 s waits and produced hallucinated text, so decode
            # once and cap the output length (a spoken complaint is a few sentences).
            temperature=0.0,
            max_new_tokens=160,
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
    return {
        "text": text,
        "language": info.language,
        "language_probability": round(info.language_probability, 3),
        "duration": round(info.duration, 2),
        "seconds": round(time.time() - started, 2),
        "model": MODEL_NAME,
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "AwaazSetuSTT/1.0"

    def send_json(self, status, body):
        payload = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):  # noqa: N802 - http.server naming
        if urlparse(self.path).path == "/health":
            return self.send_json(200, {"status": state["status"], "model": MODEL_NAME, "error": state["error"], "loaded_in": state["loaded_in"]})
        return self.send_json(404, {"error": "Not found"})

    def do_POST(self):  # noqa: N802 - http.server naming
        url = urlparse(self.path)
        if url.path != "/transcribe":
            return self.send_json(404, {"error": "Not found"})
        if state["status"] != "ready":
            return self.send_json(503, {"error": f"Speech model is {state['status']}", "status": state["status"]})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "No audio received"})
        if length > MAX_AUDIO_BYTES:
            return self.send_json(413, {"error": "Recording is too long"})
        audio = self.rfile.read(length)
        language = (parse_qs(url.query).get("language") or [""])[0].lower()
        # PyAV (bundled with faster-whisper) detects the container from the bytes, not the name.
        with tempfile.NamedTemporaryFile(suffix=".audio") as handle:
            handle.write(audio)
            handle.flush()
            try:
                result = transcribe(handle.name, language)
            except Exception as error:  # noqa: BLE001 - e.g. undecodable audio
                print(f"Transcription failed: {error}", flush=True)
                return self.send_json(422, {"error": "Could not decode or transcribe the recording"})
        print(f"[{result['language']}] {result['duration']} s audio in {result['seconds']} s: {result['text'][:80]}", flush=True)
        return self.send_json(200, result)

    def log_message(self, *_):  # keep logs to the useful lines printed above
        pass


if __name__ == "__main__":
    threading.Thread(target=load_model, daemon=True).start()
    print(f"Speech service on :{PORT} (model '{MODEL_NAME}', {DEVICE}/{COMPUTE_TYPE}); loading model…", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()

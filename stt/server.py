"""Awaaz Setu local models service: speech, language detection and understanding.

Runs open-source Whisper models (via faster-whisper / CTranslate2) and a small multilingual
sentence model (multilingual-e5-small, see nlu.py) on the local machine and exposes four endpoints:

  GET  /health                     -> {"status": "loading" | "ready" | "error" | "off", "model": ...,
                                       "lid_status": ..., "lid_model": ...}
  POST /transcribe?language=hi     -> body is the raw audio recording (webm/ogg/mp4/wav)
                                      returns {"text", "language", "language_probability",
                                               "duration", "seconds"}
  POST /detect?candidates=hi,en    -> spoken-language identification only (no transcription)
                                      returns {"language", "probability", "top", "seconds"}
  POST /classify                   -> body {"text", "labelset": "category" | "yesno"}
                                      returns {"label", "score", "margin", "scores", "ms"}

Two models, each optional: WHISPER_MODEL transcribes (set "none" to skip it) and
WHISPER_LID_MODEL only identifies the language. A small model such as "base" identifies the
language in well under a second on a CPU, so the app can detect what a citizen is speaking on
every turn while the browser's own recogniser does the fast transcription.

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

import numpy
from faster_whisper import WhisperModel, decode_audio

import nlu
import tts

# large-v3-turbo was the best open model in our tests: 9% character errors on noisy Hindi, Hinglish,
# Tamil and Marathi complaints, ~1.2 GB RAM. 'small' is 3x faster but misspells key words (40%).
MODEL_NAME = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
# Language identification model. "none" disables it (then /detect uses the main model, if any).
LID_MODEL_NAME = os.environ.get("WHISPER_LID_MODEL", "none")
OFF = {"", "none", "off", "false", "0"}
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
lid_state = {"status": "loading", "error": None, "model": None}
# Whisper labels Hindi spoken with Urdu vocabulary as "ur"; for the app both are Hindi.
LANGUAGE_ALIASES = {"ur": "hi"}
# One transcription at a time: parallel runs would only fight over the same CPU cores.
transcribe_lock = threading.Lock()


def load_model():
    if MODEL_NAME.lower() in OFF:
        state["status"] = "off"
        print("Transcription model disabled (WHISPER_MODEL=none)", flush=True)
        return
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


def load_lid_model():
    if LID_MODEL_NAME.lower() in OFF:
        lid_state["status"] = "off"
        return
    try:
        model = WhisperModel(LID_MODEL_NAME, device=DEVICE, compute_type=COMPUTE_TYPE, download_root=MODEL_DIR, cpu_threads=CPU_THREADS)
        # Warm up once, so the first citizen's request isn't the slow one.
        model.detect_language(audio=numpy.zeros(16000, dtype=numpy.float32))
        lid_state["model"] = model
        lid_state["status"] = "ready"
        print(f"Language-ID model '{LID_MODEL_NAME}' ready", flush=True)
    except Exception as error:  # noqa: BLE001 - report any load failure through /health
        lid_state["status"] = "error"
        lid_state["error"] = str(error)
        print(f"Language-ID model '{LID_MODEL_NAME}' failed to load: {error}", flush=True)


def lid_model():
    if lid_state["status"] == "ready":
        return lid_state["model"], LID_MODEL_NAME
    if state["status"] == "ready":
        return state["model"], MODEL_NAME
    return None, None


def detect(audio_path, candidates):
    """Which of the candidate languages is being spoken (probabilities renormalised over them)."""
    model, name = lid_model()
    started = time.time()
    audio = decode_audio(audio_path, sampling_rate=16000)
    with transcribe_lock:
        _, _, all_probs = model.detect_language(audio=audio, vad_filter=True, language_detection_segments=1)
    scores = {}
    for code, prob in all_probs:
        code = LANGUAGE_ALIASES.get(code, code)
        if not candidates or code in candidates:
            scores[code] = scores.get(code, 0.0) + prob
    total = sum(scores.values()) or 1.0
    ranked = sorted(((code, prob / total) for code, prob in scores.items()), key=lambda x: -x[1])
    best = ranked[0] if ranked else (None, 0.0)
    return {
        "language": best[0],
        "probability": round(best[1], 3),
        "top": [[code, round(prob, 3)] for code, prob in ranked[:3]],
        "seconds": round(time.time() - started, 2),
        "duration": round(len(audio) / 16000, 2),
        "model": name,
    }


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
            return self.send_json(200, {"status": state["status"], "model": MODEL_NAME, "error": state["error"], "loaded_in": state["loaded_in"],
                                        "lid_status": "ready" if lid_model()[0] else lid_state["status"], "lid_model": lid_model()[1] or LID_MODEL_NAME,
                                        "nlu_status": nlu.state["status"], "nlu_model": nlu.state["model"], "tts": tts.status})
        return self.send_json(404, {"error": "Not found"})

    def do_POST(self):  # noqa: N802 - http.server naming
        url = urlparse(self.path)
        if url.path == "/speak":
            return self.speak()
        if url.path == "/classify":
            return self.classify()
        if url.path not in ("/transcribe", "/detect"):
            return self.send_json(404, {"error": "Not found"})
        detecting = url.path == "/detect"
        if detecting and not lid_model()[0]:
            return self.send_json(503, {"error": f"Language-ID model is {lid_state['status']}", "status": lid_state["status"]})
        if not detecting and state["status"] != "ready":
            return self.send_json(503, {"error": f"Speech model is {state['status']}", "status": state["status"]})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "No audio received"})
        if length > MAX_AUDIO_BYTES:
            return self.send_json(413, {"error": "Recording is too long"})
        audio = self.rfile.read(length)
        query = parse_qs(url.query)
        language = (query.get("language") or [""])[0].lower()
        candidates = {c for c in (query.get("candidates") or [""])[0].lower().split(",") if c in SUPPORTED_LANGUAGES}
        # PyAV (bundled with faster-whisper) detects the container from the bytes, not the name.
        with tempfile.NamedTemporaryFile(suffix=".audio") as handle:
            handle.write(audio)
            handle.flush()
            try:
                if detecting:
                    result = detect(handle.name, candidates)
                    print(f"[detect] {result['duration']} s audio -> {result['top']} in {result['seconds']} s", flush=True)
                    return self.send_json(200, result)
                result = transcribe(handle.name, language)
            except Exception as error:  # noqa: BLE001 - e.g. undecodable audio
                print(f"{'Language detection' if detecting else 'Transcription'} failed: {error}", flush=True)
                return self.send_json(422, {"error": "Could not decode or process the recording"})
        print(f"[{result['language']}] {result['duration']} s audio in {result['seconds']} s: {result['text'][:80]}", flush=True)
        return self.send_json(200, result)

    def speak(self):
        """POST {"text", "lang"} -> audio/wav, spoken by the Piper voice for that language."""
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(min(length, 20_000)) or b"{}")
            text = str(body.get("text", "")).strip()[:600]
            if not text:
                return self.send_json(400, {"error": "No text"})
            audio = tts.speak(text, str(body.get("lang", "hi")))
        except RuntimeError as error:  # voice still downloading: the browser's voice takes over
            return self.send_json(503, {"error": str(error)})
        except Exception as error:  # noqa: BLE001
            print(f"Speech synthesis failed: {error}", flush=True)
            return self.send_json(422, {"error": "Could not synthesise speech"})
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)

    def classify(self):
        if nlu.state["status"] != "ready":
            return self.send_json(503, {"error": f"Understanding model is {nlu.state['status']}"})
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(min(length, 100_000)) or b"{}")
            text = str(body.get("text", "")).strip()[:1000]
            labelset = body.get("labelset", "category")
            if not text:
                return self.send_json(400, {"error": "No text"})
            result = nlu.classify(text, labelset)
        except KeyError:
            return self.send_json(400, {"error": "Unknown labelset"})
        except Exception as error:  # noqa: BLE001
            print(f"Classification failed: {error}", flush=True)
            return self.send_json(422, {"error": "Could not classify the text"})
        print(f"[classify:{labelset}] {result['label']} {result['score']} (+{result['margin']}) in {result['ms']} ms: {text[:60]}", flush=True)
        return self.send_json(200, result)

    def log_message(self, *_):  # keep logs to the useful lines printed above
        pass


if __name__ == "__main__":
    threading.Thread(target=load_model, daemon=True).start()
    threading.Thread(target=load_lid_model, daemon=True).start()
    threading.Thread(target=nlu.load, daemon=True).start()
    threading.Thread(target=tts.download_all, daemon=True).start()
    print(f"Speech service on :{PORT} (transcribe '{MODEL_NAME}', language-ID '{LID_MODEL_NAME}', {DEVICE}/{COMPUTE_TYPE}); loading…", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()

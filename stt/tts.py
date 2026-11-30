"""Text to speech for Awaaz Setu with Piper (open-source neural TTS, runs on the CPU).

Browser voices vary by device: Chrome's Hindi voice is generated online and can stutter, and
many devices have no Tamil, Bengali or Marathi voice at all. Piper gives every citizen the same
clear voice in all five languages, about 9x faster than real time on a laptop CPU (a sentence
takes ~0.6 s), with no internet needed once the voices are downloaded.

Voices download in the background on first start (~360 MB into the models volume) and load into
memory on first use. Recent sentences are cached, so the agent's fixed lines replay instantly.
"""

import io
import os
import re
import threading
import time
import urllib.request
import wave
from collections import OrderedDict

BASE_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
VOICE_DIR = os.path.join(os.environ.get("WHISPER_MODEL_DIR", "/models"), "piper")
ENABLED = os.environ.get("TTS", "on").lower() not in {"", "none", "off", "0", "false"}
# One voice per app language. Indian voices where Piper has them; English uses a clear British
# voice (Piper has no Indian-English voice).
VOICES = {
    "hi": "hi/hi_IN/priyamvada/medium/hi_IN-priyamvada-medium",
    "en": "en/en_GB/jenny_dioco/medium/en_GB-jenny_dioco-medium",
    "ta": "ta/ta_IN/google/medium/ta_IN-google-medium",
    "mr": "mr/mr_IN/google/medium/mr_IN-google-medium",
    "bn": "bn/bn_BD/google/medium/bn_BD-google-medium",
}
# Multi-speaker voices: a clear female speaker, so the agent sounds the same across languages.
SPEAKER = {"ta": 0, "mr": 0, "bn": 0}
# Speaking pace: >1 is slower. A calm pace is easier to follow on a phone and for elderly listeners.
LENGTH_SCALE = float(os.environ.get("TTS_LENGTH_SCALE", "1.15"))
# Indian words the English voice reads like English ("Namaste" came out as "namast"): respell
# them for the voice only; the text on screen is unchanged.
PRONOUNCE = {
    "en": [(r"\bNamaste\b", "Namastay"), (r"\bnamaste\b", "namastay"), (r"\bSetu\b", "Saytu"),
           (r"\bji\b", "jee"), (r"\bhaan\b", "haan"), (r"\bmohalla\b", "mo-hulla")],
}

status = {lang: "off" if not ENABLED else "waiting" for lang in VOICES}
_voices, _locks = {}, {lang: threading.Lock() for lang in VOICES}
_cache, _cache_lock, CACHE_SIZE = OrderedDict(), threading.Lock(), 400


def _path(lang):
    return os.path.join(VOICE_DIR, os.path.basename(VOICES[lang]))


def download_all():
    """Fetch every voice file once, Hindi and English first (they are used most)."""
    if not ENABLED:
        return
    os.makedirs(VOICE_DIR, exist_ok=True)
    for lang in VOICES:
        target = _path(lang)
        try:
            status[lang] = "downloading"
            for ext in (".onnx.json", ".onnx"):
                if not os.path.exists(target + ext):
                    urllib.request.urlretrieve(BASE_URL + VOICES[lang] + ext, target + ext + ".part")
                    os.replace(target + ext + ".part", target + ext)
            status[lang] = "ready"
        except Exception as error:  # noqa: BLE001 - report through /health, browser voice takes over
            status[lang] = "error"
            print(f"Voice '{lang}' download failed: {error}", flush=True)
    print(f"Voices: {status}", flush=True)
    # Warm up the most used voices, so the first reply in a conversation isn't the slow one.
    for lang, text in (("hi", "नमस्ते।"), ("en", "Hello.")):
        try:
            speak(text, lang)
        except Exception as error:  # noqa: BLE001
            print(f"Voice '{lang}' warm-up failed: {error}", flush=True)


def _voice(lang):
    if lang not in _voices:
        from piper import PiperVoice  # installed in the image (piper-tts)
        _voices[lang] = PiperVoice.load(_path(lang) + ".onnx")
    return _voices[lang]


def speak(text, lang):
    """WAV bytes for the text, or raises if the voice isn't available yet."""
    lang = lang if lang in VOICES else "hi"
    if status.get(lang) != "ready":
        raise RuntimeError(f"voice {lang} is {status.get(lang)}")
    key = (lang, text)
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    from piper import SynthesisConfig
    started = time.time()
    for pattern, spoken in PRONOUNCE.get(lang, []):
        text = re.sub(pattern, spoken, text)
    buf = io.BytesIO()
    with _locks[lang]:  # one synthesis per voice at a time
        voice = _voice(lang)
        config = SynthesisConfig(speaker_id=SPEAKER.get(lang), length_scale=LENGTH_SCALE)
        with wave.open(buf, "wb") as wav:
            voice.synthesize_wav(text, wav, syn_config=config)
    data = buf.getvalue()
    with _cache_lock:
        _cache[key] = data
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    print(f"[tts:{lang}] {len(text)} chars in {time.time() - started:.2f} s", flush=True)
    return data

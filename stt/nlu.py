"""Small multilingual understanding model for Awaaz Setu.

multilingual-e5-small (118M parameters, ~100 languages) turns a sentence into a 384-number vector
of its meaning; sentences that mean the same thing get similar vectors whatever the language or
script. The quantised ONNX build is ~118 MB, loads in seconds, and embeds a sentence in ~10 ms on
a CPU, so no LLM server is needed.

Classification is nearest-example: each label has example sentences (nlu_examples.json) in
Hindi, Hinglish, English, Marathi, Tamil and Bengali, and a new sentence gets the label of its
closest example. The caller decides how sure is sure enough from the margin over the runner-up.

On 57 held-out complaints we compared it with paraphrase-multilingual-MiniLM-L12-v2 (same size):
e5-small's top guess was right 41/57 times vs 26/57, and 26/32 of its confident guesses were right
vs 25/46. Set EMBED_MODEL / EMBED_PREFIX to swap models.
"""

import json
import os
import threading
import time

import numpy

MODEL_REPO = os.environ.get("EMBED_MODEL", "Xenova/multilingual-e5-small")
# e5 models expect every input to start with "query: ".
PREFIX = os.environ.get("EMBED_PREFIX", "query: " if "e5" in MODEL_REPO.lower() else "")
MODEL_FILE = os.environ.get("EMBED_MODEL_FILE", "onnx/model_quantized.onnx")
CACHE_DIR = os.path.join(os.environ.get("WHISPER_MODEL_DIR", "/models"), "hf")
EXAMPLES_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "nlu_examples.json")
TOP_K = int(os.environ.get("EMBED_TOP_K", "1"))  # 1 = closest example; measured best for e5-small

state = {"status": "loading", "error": None, "model": MODEL_REPO.split("/")[-1]}
_lock = threading.Lock()
_session = _tokenizer = None
_labelsets = {}  # labelset -> (labels list, example vectors, label index per example)


def _embed(texts):
    encoded = _tokenizer.encode_batch([PREFIX + t for t in texts])
    ids = numpy.array([e.ids for e in encoded], dtype=numpy.int64)
    mask = numpy.array([e.attention_mask for e in encoded], dtype=numpy.int64)
    feed = {"input_ids": ids, "attention_mask": mask}
    if "token_type_ids" in _input_names:
        feed["token_type_ids"] = numpy.zeros_like(ids)
    with _lock:
        hidden = _session.run(None, feed)[0]
    vectors = (hidden * mask[..., None]).sum(1) / mask.sum(1, keepdims=True)  # mean pooling
    return vectors / numpy.linalg.norm(vectors, axis=1, keepdims=True)


def load():
    global _session, _tokenizer, _input_names
    if MODEL_REPO.lower() in {"", "none", "off"}:
        state["status"] = "off"
        return
    started = time.time()
    try:
        from huggingface_hub import hf_hub_download  # installed with faster-whisper
        import onnxruntime
        from tokenizers import Tokenizer

        model_path = hf_hub_download(MODEL_REPO, MODEL_FILE, cache_dir=CACHE_DIR)
        tokenizer_path = hf_hub_download(MODEL_REPO, "tokenizer.json", cache_dir=CACHE_DIR)
        _session = onnxruntime.InferenceSession(model_path, providers=["CPUExecutionProvider"])
        _input_names = {i.name for i in _session.get_inputs()}
        _tokenizer = Tokenizer.from_file(tokenizer_path)
        _tokenizer.enable_truncation(128)
        _tokenizer.enable_padding()
        with open(EXAMPLES_FILE, encoding="utf-8") as handle:
            examples = json.load(handle)
        for name, groups in examples.items():
            if name.startswith("_"):
                continue
            labels = list(groups)
            texts, owners = [], []
            for index, label in enumerate(labels):
                texts += groups[label]
                owners += [index] * len(groups[label])
            _labelsets[name] = (labels, _embed(texts), numpy.array(owners))
        state["status"] = "ready"
        print(f"Understanding model '{state['model']}' ready in {round(time.time() - started, 1)} s", flush=True)
    except Exception as error:  # noqa: BLE001 - report any load failure through /health
        state["status"] = "error"
        state["error"] = str(error)
        print(f"Understanding model failed to load: {error}", flush=True)


def classify(text, labelset="category"):
    labels, vectors, owners = _labelsets[labelset]
    started = time.time()
    similarities = vectors @ _embed([text])[0]
    scores = {}
    for index, label in enumerate(labels):
        top = numpy.sort(similarities[owners == index])[-TOP_K:]
        scores[label] = float(top.mean())
    ranked = sorted(scores.items(), key=lambda item: -item[1])
    return {
        "label": ranked[0][0],
        "score": round(ranked[0][1], 3),
        "margin": round(ranked[0][1] - ranked[1][1], 3),
        "scores": {label: round(score, 3) for label, score in ranked},
        "ms": round((time.time() - started) * 1000, 1),
    }

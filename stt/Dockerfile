FROM python:3.11-slim
WORKDIR /app
# piper-tts: open-source neural text to speech (Hindi, Tamil, Bengali, Marathi, English voices)
RUN pip install --no-cache-dir faster-whisper==1.2.1 piper-tts==1.8.0
COPY server.py nlu.py nlu_examples.json tts.py ./
# /models is created here and owned by the runtime user, so the named volume mounted on it
# inherits that ownership and the model download works on Linux hosts too.
RUN useradd --create-home --uid 1001 stt && mkdir -p /models && chown -R stt:stt /models /app
USER stt
ENV PYTHONUNBUFFERED=1 WHISPER_MODEL_DIR=/models HF_HOME=/models/hf PORT=8000
EXPOSE 8000
CMD ["python", "server.py"]

FROM python:3.11-slim
WORKDIR /app
RUN pip install --no-cache-dir faster-whisper==1.2.1
COPY server.py nlu.py nlu_examples.json ./
# /models is created here and owned by the runtime user, so the named volume mounted on it
# inherits that ownership and the model download works on Linux hosts too.
RUN useradd --create-home --uid 1001 stt && mkdir -p /models && chown -R stt:stt /models /app
USER stt
ENV PYTHONUNBUFFERED=1 WHISPER_MODEL_DIR=/models HF_HOME=/models/hf PORT=8000
EXPOSE 8000
CMD ["python", "server.py"]

# Awaaz Setu as a single container for Hugging Face Spaces (free "CPU basic": 2 vCPU, 16 GB RAM).
# The usual setup (docker-compose.yml) runs the app and the local models as two containers; a
# Space runs one, so this image has both: Node for the app, Python for the models service.
# The models (Whisper base, multilingual-e5-small, Piper voices) download on first start.
FROM node:20-slim AS node

FROM python:3.11-slim
# Node.js runtime, copied from the official image (same Debian base).
COPY --from=node /usr/local/bin/node /usr/local/bin/node

# Models service dependencies (same versions as stt/Dockerfile).
RUN pip install --no-cache-dir faster-whisper==1.2.1 piper-tts==1.8.0

# Spaces run the container as user 1000; give it a home for the app and the model downloads.
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user PYTHONUNBUFFERED=1 \
    WHISPER_MODEL=none WHISPER_LID_MODEL=base WHISPER_MODEL_DIR=/home/user/models HF_HOME=/home/user/models/hf \
    PORT=7860 LID_URL=http://127.0.0.1:8000 NLU_URL=http://127.0.0.1:8000 TTS_URL=http://127.0.0.1:8000
WORKDIR /home/user/app
COPY --chown=user package.json server.js agent.js agent-lines.js call-lines.js geo.js ./
COPY --chown=user gazetteer ./gazetteer
COPY --chown=user public ./public
COPY --chown=user stt ./stt
COPY --chown=user start.sh ./
# Windows checkouts can add \r to the script; strip it so it runs on Linux.
RUN mkdir -p /home/user/models data && sed -i 's/\r$//' start.sh && chmod +x start.sh

EXPOSE 7860
CMD ["./start.sh"]

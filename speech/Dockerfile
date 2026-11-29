# Prana AI local speech-to-text (faster-whisper, CPU int8). Internal service: not published to the host.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HOME=/models
RUN pip install "faster-whisper==1.1.0" "fastapi==0.115.6" "uvicorn==0.32.1" "requests==2.32.3" "av==12.3.0" \
    && useradd --create-home --uid 10001 speech && mkdir -p /models && chown speech /models
WORKDIR /app
COPY app.py .
USER speech
EXPOSE 9000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "9000", "--workers", "1"]

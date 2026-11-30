# Prana AI local speech service: speech-to-text (faster-whisper) and text-to-speech (Meta MMS-TTS via transformers).
# Whisper runs on an NVIDIA GPU when docker-compose.gpu.yml gives the container one, otherwise on CPU (int8).
# Text-to-speech runs on CPU. Internal service: not published to the host.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HOME=/models
RUN pip install "faster-whisper==1.1.0" "fastapi==0.115.6" "uvicorn==0.32.1" "requests==2.32.3" "av==12.3.0" \
    && useradd --create-home --uid 10001 speech && mkdir -p /models && chown speech /models
# Text-to-speech: CPU-only PyTorch (the CUDA build would add ~3 GB to the image and ~0.5-1 GB of VRAM for a 36 M
# parameter model that already runs fast enough on CPU) and transformers' VITS implementation.
# transformers 4.46 needs huggingface_hub < 1.0 and tokenizers 0.20, which faster-whisper 1.1.0 also accepts.
RUN pip install --index-url https://download.pytorch.org/whl/cpu "torch==2.5.1" \
    && pip install "transformers==4.46.3"
# GPU speech-to-text: CTranslate2 4.9 loads CUDA 12 cuBLAS at run time (it does not use cuDNN). The NVIDIA driver
# itself (libcuda) is mounted by the container runtime when a GPU is reserved; without one this is unused.
RUN pip install "nvidia-cublas-cu12==12.4.5.8"
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.12/site-packages/nvidia/cublas/lib
WORKDIR /app
COPY app.py tts.py ./
USER speech
EXPOSE 9000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "9000", "--workers", "1"]

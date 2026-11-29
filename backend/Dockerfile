FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
# ENABLE_YOLO_BUILD=false gives a slim image without torch/ultralytics (vision falls back to HOG/heuristic).
ARG ENABLE_YOLO_BUILD=true
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN if [ "$ENABLE_YOLO_BUILD" = "true" ]; then \
        pip install --no-cache-dir --retries 10 --timeout 120 torch torchvision --index-url https://download.pytorch.org/whl/cpu \
        && pip install --no-cache-dir --retries 10 --timeout 120 -r requirements.txt \
        && (python -c "from ultralytics import YOLO; YOLO('yolov8n.pt')" || echo "YOLO weights unavailable, HOG fallback will be used"); \
    else \
        grep -v "ultralytics" requirements.txt > reqs_light.txt \
        && pip install --no-cache-dir --retries 10 --timeout 120 -r reqs_light.txt; \
    fi
COPY . .
# Pre-train the (synthetic) legacy bed model at build time; runtime retrains if the file is missing.
RUN python -c "import ml_predictor as m; m.train_and_save()" || true
RUN useradd --system --uid 10001 --home /app prana && mkdir -p /data && chown -R prana:prana /app /data
# The entrypoint fixes ownership of mounted volumes, then runs everything as the non-root user "prana".
ENTRYPOINT ["sh", "/app/docker-entrypoint.sh"]
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --retries=10 CMD curl -fsS http://localhost:8000/api/v1/health || exit 1
# Apply database migrations, then serve. Use a process manager / multiple replicas in production.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn main:app --host 0.0.0.0 --port 8000"]

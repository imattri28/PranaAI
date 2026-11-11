FROM python:3.11-slim
WORKDIR /app
ARG ENABLE_YOLO_BUILD=true
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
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
# Pre-train bed model at build time; runtime retrains if file is missing.
RUN python -c "import ml_predictor as m; m.train_and_save()" || true
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

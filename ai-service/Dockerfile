# Сервис эмбеддингов «Читальни»: FastAPI + sentence-transformers на CPU.
FROM python:3.12-slim
WORKDIR /app
ENV HF_HOME=/models/hf \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
COPY requirements.txt .
# Сначала CPU-вариант torch с индекса PyTorch — иначе pip вытянет
# CUDA-сборку (~3 ГБ nvidia-колёс) как зависимость sentence-transformers.
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r requirements.txt
COPY app.py .
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=10s --start-period=180s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8001/health')" || exit 1
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]

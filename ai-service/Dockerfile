# Сервис эмбеддингов «Читальни»: FastAPI + sentence-transformers на CPU.
FROM python:3.12-slim
WORKDIR /app
ENV HF_HOME=/models/hf \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
COPY requirements.txt ./
# wheels/ — опциональные предскачанные колёса (не в git, см. .gitignore).
# Если папка пуста — ставим с сети; если колёса есть — ставим оффлайн:
# это ускоряет сборку на медленных/удалённых docker-демонах и делает её
# детерминированной. Скачивание: scripts/download-wheels.sh
COPY wheels/ ./wheels/
RUN if ls wheels/*.whl >/dev/null 2>&1; then \
        pip install --no-index --find-links=wheels torch && \
        pip install --no-index --find-links=wheels -r requirements.txt; \
    else \
        pip install torch --index-url https://download.pytorch.org/whl/cpu && \
        pip install -r requirements.txt; \
    fi
COPY app.py .
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=10s --start-period=180s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8001/health')" || exit 1
CMD ["python", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001", "--workers", "1"]

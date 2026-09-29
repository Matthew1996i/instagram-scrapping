FROM python:3.11-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates libatomic1 libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY download_model.py ./
RUN python download_model.py
COPY --chmod=0444 server.py ./
USER 65534:65534
ENV PYTHONUNBUFFERED=1
CMD ["python", "server.py"]

# Layanan pelatih 3 juri ML (jalan sebagai cron di Railway, mati sendiri setelah selesai)
FROM python:3.13-slim
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY train.py .
CMD ["python", "-u", "train.py"]

FROM python:3.11-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY correlator.py .

ENV ES_URL=https://localhost:9200
ENV ES_USERNAME=elastic
ENV ES_PASSWORD=changeme
ENV POLL_SECONDS=30
ENV LOG_LEVEL=INFO

CMD ["python", "-u", "correlator.py"]

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app
COPY server.py ./
COPY static ./static

EXPOSE 8000
USER nobody

CMD ["python", "server.py"]

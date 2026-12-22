FROM node:22-bookworm-slim AS dashboard
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY app/ app/
COPY public/ public/
COPY tsconfig.json next.config.mjs ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM python:3.13-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* && useradd --create-home analyst
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY api.py features.py ./
COPY model/ model/
COPY public/ public/
COPY --from=dashboard /app/out/ out/
ENV DB_PATH=/home/analyst/history.db PYTHONDONTWRITEBYTECODE=1 PORT=8000
USER analyst
EXPOSE 8000
CMD ["sh","-c","exec python -m uvicorn api:app --host 0.0.0.0 --port \"$PORT\""]

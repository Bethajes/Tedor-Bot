# The website
FROM node:22-slim AS web
WORKDIR /web
COPY mini-app/package.json mini-app/package-lock.json ./
RUN npm ci
COPY mini-app/ ./
RUN npm run build

# The bot, the API and the built website in one process
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY run.py ./
COPY app/ app/
COPY --from=web /web/dist mini-app/dist
RUN useradd --create-home tedor && mkdir data && chown tedor data
USER tedor
EXPOSE 8000
# Hosts that choose the port pass it as PORT.
CMD ["sh", "-c", "API_PORT=${PORT:-${API_PORT:-8000}} exec python run.py"]

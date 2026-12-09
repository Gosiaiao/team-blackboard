FROM node:22-slim

WORKDIR /app

COPY package.json ./
COPY server ./server
COPY public ./public

RUN mkdir -p /data

ENV HOST=0.0.0.0
ENV PORT=3080
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 3080

CMD ["node", "server/index.js"]

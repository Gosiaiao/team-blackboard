FROM node:22-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build

FROM node:22-slim AS runner

WORKDIR /app

COPY package.json ./
COPY server ./server
COPY --from=builder /app/dist ./dist

RUN mkdir -p /data

ENV HOST=0.0.0.0
ENV PORT=3080
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 3080

CMD ["node", "server/index.js"]

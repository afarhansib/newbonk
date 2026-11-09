FROM node:24-bookworm-slim

# raknet-native (default) needs a native build at npm install
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ cmake ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY index.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY web ./web

ENV NODE_ENV=production

# Mount .env and ./data at runtime (docker-compose.yml)
CMD ["node", "index.js"]

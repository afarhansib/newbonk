FROM node:24-bookworm-slim

# raknet-native (default) needs a native build at npm install
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ cmake ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY web-next/package.json web-next/package-lock.json ./web-next/
RUN npm --prefix web-next ci

COPY index.js ./
COPY vendor ./vendor
COPY native ./native
COPY scripts ./scripts
RUN bash scripts/build-biome.sh
COPY lib ./lib
COPY web-next ./web-next
RUN npm --prefix web-next run build \
  && rm -rf web-next/node_modules

ENV NODE_ENV=production

# Mount .env and ./data at runtime (docker-compose.yml)
CMD ["node", "index.js"]

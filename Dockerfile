# syntax=docker/dockerfile:1.7
FROM node:24-bookworm-slim AS deps

# raknet-native (default) needs a native build at npm install
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ cmake ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

FROM deps AS biome
COPY vendor ./vendor
COPY native ./native
COPY scripts/build-biome.sh ./scripts/build-biome.sh
RUN bash scripts/build-biome.sh

FROM node:24-bookworm-slim AS web
WORKDIR /app/web-next
COPY web-next/package.json web-next/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY web-next ./
RUN npm run build

FROM node:24-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY --from=deps /app/node_modules ./node_modules
COPY --from=biome /app/build/biome.node ./build/biome.node
COPY package.json index.js ./
COPY scripts ./scripts
COPY lib ./lib
COPY --from=web /app/web-next/dist ./web-next/dist

# Mount .env and ./data at runtime (docker-compose.yml)
CMD ["node", "index.js"]

FROM node:22-bookworm-slim AS build

WORKDIR /src

COPY off-chain/package.json off-chain/package-lock.json off-chain/
RUN cd off-chain && npm ci

COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci

COPY . .

RUN cd off-chain && npm run build
RUN cd frontend && npm run build:app

FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY off-chain/package.json off-chain/package-lock.json off-chain/
RUN cd off-chain && npm ci --omit=dev

COPY --from=build /src/off-chain/dist off-chain/dist
COPY --from=build /src/frontend/dist frontend/dist
COPY --from=build /src/site site
COPY --from=build /src/deployments deployments

WORKDIR /app/off-chain

ENV HOST=0.0.0.0
ENV PORT=8080
# An x402 payment arrives as a header, and a script spend is too big for the
# 16 KiB default the runtime reads.
ENV NODE_OPTIONS=--max-http-header-size=131072
ENV GLASSWING_DATA_DIR=/data

EXPOSE 8080

CMD ["node", "dist/control/start.js"]

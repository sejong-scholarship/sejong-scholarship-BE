# 운영 이미지. 빌드는 GitHub Actions에서 한다 (서버 메모리 1GB로는 빌드가 버겁다).
FROM node:24-slim AS base
# Prisma 엔진이 openssl을 쓴다
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM base
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY prisma ./prisma
# prisma CLI는 배포 때 마이그레이션에 쓰므로 운영 의존성에 있다
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY data ./data
COPY schemas ./schemas
USER node
EXPOSE 4000
CMD ["node", "dist/main"]

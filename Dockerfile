# ---------- сборка Next.js (standalone) ----------
FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
# Каталог / страница книги генерируются статически — нужна засиденная БД:
#   npm run fetch-data && npm run seed  (перед docker compose build)
RUN pnpm build

# ---------- рантайм ----------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
COPY --from=builder --chown=app:app /app/public ./public
COPY --from=builder --chown=app:app /app/data ./data
USER app
EXPOSE 3000
CMD ["node", "server.js"]

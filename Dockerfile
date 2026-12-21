# One image: Express API that also serves the built Next.js app.
FROM node:22-slim AS web
WORKDIR /web
COPY apps/web/package*.json ./
RUN npm ci
COPY apps/web .
RUN npm run build

FROM node:22-slim
WORKDIR /app/api
COPY apps/api/package*.json ./
RUN npm ci --omit=dev
COPY apps/api/src src
COPY apps/api/db db
COPY --from=web /web/out ../web/out
ENV NODE_ENV=production
USER node
HEALTHCHECK CMD node -e "fetch('http://localhost:'+(process.env.PORT||4000)+'/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "if [ \"$DEMO_MODE\" = true ]; then npx tsx src/seed.ts; else npx tsx src/migrate.ts; fi && exec npx tsx src/server.ts"]

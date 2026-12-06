FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
RUN corepack enable && corepack prepare pnpm@10.24.0 --activate && pnpm install --frozen-lockfile
COPY apps apps
COPY packages packages
COPY scripts scripts
COPY docs/INTRUTH-LICENSE.txt docs/INTRUTH-LICENSE.txt
RUN node scripts/build.mjs && mkdir -p /runtime && cp -RL node_modules/zod node_modules/ws /runtime/

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 AI_PROVIDER=gemini STT_PROVIDER=gemini SPEAKER_GROUPING=off REQUEST_TIMEOUT_MS=60000
WORKDIR /app
COPY --from=build --chown=node:node /src/dist /app/dist
COPY --from=build --chown=node:node /runtime /app/node_modules
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e 'fetch(`http://127.0.0.1:${process.env.PORT}/readyz`).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))'
CMD ["node", "dist/api/server.js"]

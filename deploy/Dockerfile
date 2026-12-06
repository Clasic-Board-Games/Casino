# One image for Paper Moon Casino: the game server, which also serves the built client at /.
# Build from the repo root:
#   docker build -f deploy/Dockerfile -t paper-moon .
#   docker build -f deploy/Dockerfile --build-arg VITE_BASE=/play/paper-moon/ -t paper-moon .
FROM node:22-slim AS build
WORKDIR /app
ARG VITE_BASE=/
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/rules/package.json packages/rules/
COPY packages/server/package.json packages/server/
COPY packages/launcher-mock/package.json packages/launcher-mock/
COPY packages/client/package.json packages/client/
RUN npm ci --workspace @paper-moon/rules --workspace @paper-moon/server --workspace @paper-moon/client --include-workspace-root
COPY packages/rules packages/rules
COPY packages/server packages/server
COPY packages/client packages/client
RUN npm run build -w @paper-moon/rules \
 && npm run build -w @paper-moon/server \
 && VITE_BASE=$VITE_BASE VITE_DEV_LOGIN=0 npm run build -w @paper-moon/client \
 && npm prune --omit=dev --workspace @paper-moon/server --workspace @paper-moon/rules

FROM node:22-slim
ENV NODE_ENV=production DATA_DIR=/data PORT=2567 CLIENT_DIR=/app/client
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/rules/package.json packages/rules/package.json
COPY --from=build /app/packages/rules/dist packages/rules/dist
COPY --from=build /app/packages/server/package.json packages/server/package.json
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/client/dist client
VOLUME /data
EXPOSE 2567
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:2567/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "packages/server/dist/index.js"]

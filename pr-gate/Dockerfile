FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY src ./src
RUN npm ci && npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
RUN npm install -g --no-fund --no-audit @opencode/cli@2.5.1
COPY opencode/opencode.json /etc/opencode/opencode.json
ENV OPENCODE_DISABLE_PROJECT_CONFIG=1
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
# No USER: container actions must run as root to access GITHUB_WORKSPACE.
ENTRYPOINT ["node", "/app/dist/main.js"]

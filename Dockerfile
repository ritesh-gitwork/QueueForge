FROM node:24-bookworm-slim AS base
WORKDIR /app
FROM base AS build
RUN --mount=type=secret,id=ca if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; npm install -g pnpm@10.32.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/sdk/package.json packages/sdk/
RUN --mount=type=secret,id=ca --mount=type=cache,target=/pnpm if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; pnpm install --frozen-lockfile --store-dir=/pnpm
COPY . .
RUN pnpm generate && pnpm build && node infrastructure/docker/runtime.mjs /runtime

FROM nginxinc/nginx-unprivileged:1.29-alpine AS dashboard
COPY --chmod=644 infrastructure/nginx/static.conf /etc/nginx/conf.d/default.conf
COPY --chown=101:101 --from=build /app/apps/dashboard/dist /usr/share/nginx/html

FROM base AS server
COPY --chown=node:node --from=build /runtime/ ./
USER node
CMD ["node","dist/apps/api/index.js"]

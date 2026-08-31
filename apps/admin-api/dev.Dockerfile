# Nest 12 packages are ESM-only; a CommonJS app reaches them through
# require(esm), unflagged from Node 20.19/22.12 on. Pinned to 26 to match
# mise.toml, which is what the repo develops against.
FROM node:26-alpine

WORKDIR /app

# build-base and python3 are what node-gyp needs: without them the native
# dependencies (ssh2, cpu-features) fail to compile on every install.
# pnpm is pinned because an unpinned one silently drifts away from the
# lockfile format.
RUN apk add --no-cache libc6-compat build-base python3 \
  && npm install -g pnpm@10.33.2

COPY pnpm-workspace.yaml ./
COPY package.json pnpm-lock.yaml ./

COPY apps/admin-api/.env apps/admin-api/
COPY apps/admin-api/package.json apps/admin-api/
# The `...` in the filter below pulls in workspace dependencies, so their
# manifests have to be here before the install runs.
COPY apps/packages/contracts/package.json apps/packages/contracts/

# contracts is named a second time on purpose: `...` installs a workspace
# dependency's runtime deps but not its devDependencies, which would leave
# the build below without a tsc to run.
RUN pnpm install --filter ./apps/admin-api... --filter @route-bastion/contracts

# @route-bastion/contracts resolves through its dist/, which .dockerignore
# keeps out of the build context - so it is compiled here. Editing the
# contracts package means rebuilding this image; the compose volumes only
# mount apps/admin-api.
COPY apps/packages/contracts apps/packages/contracts/
RUN pnpm --filter @route-bastion/contracts build

# src/proto is a symlink to apps/packages/proto, and the gRPC server loads
# the .proto at runtime from dist/. Without the target present the symlink
# dangles, nest copies no asset, and startAllMicroservices throws.
COPY apps/packages/proto apps/packages/proto/

WORKDIR /app/apps/admin-api

EXPOSE 3000 5000 9229

CMD ["pnpm", "start:debug"]

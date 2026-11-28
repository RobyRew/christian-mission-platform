# One container file for the three services. The build context is the repository root:
#
#   docker build -f infra/docker/service.Dockerfile --build-arg SERVICE=web .
#
# SERVICE is web, app or worker. Each service's build bundles every package it imports, so the image holds
# the Node runtime, the service's package.json (which names the built entry in "main") and its dist
# directory, and no node_modules. Library vulnerabilities are therefore gated by `npm audit` on the
# lockfile; the image scan covers the operating-system layer and the runtime.
#
# The image carries no HEALTHCHECK: health is probed from the host over HTTP
# (docs/plan/02-architecture.md §12). Run it with an init process (`docker run --init`, or `init: true` in a
# compose file) so that a stop signal reaches Node as an ordinary process rather than as process 1.

ARG NODE_IMAGE=node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5

# Installs every workspace from the lockfile and builds the one service.
FROM ${NODE_IMAGE} AS build
ARG SERVICE
ENV ASTRO_TELEMETRY_DISABLED=1
WORKDIR /repo
# The session helper is installed from its repository until it is released as a package (I-18). npm prepares
# such a dependency by installing what the helper itself is developed with, and one of those is a native
# module with no ready-made build for this image: the install stopped for want of a compiler. This stage gets
# one; nothing of this stage but the service's dist and package.json reaches the image.
RUN apk add --no-cache python3 make g++
COPY . .
RUN npm ci
RUN npm run build --workspace "@platform/${SERVICE}"

FROM ${NODE_IMAGE} AS runtime
ARG SERVICE
# The package managers are not needed to run a service; without them the image holds less to patch.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080
WORKDIR /srv
COPY --from=build /repo/apps/${SERVICE}/package.json ./package.json
COPY --from=build /repo/apps/${SERVICE}/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK NONE
CMD ["node", "."]

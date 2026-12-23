# One container file for the three services and the two one-shot tools. The build context is the
# repository root:
#
#   docker build -f infra/docker/service.Dockerfile --build-arg SERVICE=web .
#
# SERVICE is web, app or worker, or ops or idp-provision (docs/slices/P0-07.md, decision 3): a workspace
# under apps/. Each service's build bundles every package it imports, so the image holds
# the Node runtime, the service's package.json (which names the built entry in "main") and its dist
# directory. Its node_modules is empty, except in the worker's image, which holds the one package its bundle
# cannot carry (`sharp`, with its native binary and libvips) and that package's run-time dependencies,
# copied from the lockfile's install. Library vulnerabilities are therefore gated by `npm audit` on the
# lockfile; the image scan covers the operating-system layer, the runtime and that copy.
#
# The image carries no HEALTHCHECK: health is probed from the host over HTTP
# (docs/plan/02-architecture.md §12). Run it with an init process (`docker run --init`, or `init: true` in a
# compose file) so that a stop signal reaches Node as an ordinary process rather than as process 1.

ARG NODE_IMAGE=node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5
# The programs of the server's own PostgreSQL, for the image of `ops` alone. The Alpine release in the tag is the
# one NODE_IMAGE is built on (3.24), so that the programs find the libraries they were linked with; the two
# lines move together. The major version is the one of `postgres` in infra/compose/server.yml.
ARG POSTGRES_IMAGE=postgres:19-alpine3.24@sha256:aa5f1dbf672ed8bedc75f350272ce9614808adb0891aeed17ddcc7178b210cb4

# Installs every workspace from the lockfile and builds the one service.
FROM ${NODE_IMAGE} AS build
ARG SERVICE
ENV ASTRO_TELEMETRY_DISABLED=1
WORKDIR /repo
# The session helper is installed from its repository's tag. npm prepares such a dependency by installing
# what the helper itself is developed with, and one of those is a native module with no ready-made build
# for this image: the install stopped for want of a compiler. This stage gets one, for as long as the
# helper comes from its repository; nothing of this stage but the service's dist and package.json
# reaches the image.
RUN apk add --no-cache python3 make g++
COPY . .
RUN npm ci
RUN npm run build --workspace "@platform/${SERVICE}"
# A package that cannot be bundled is copied, with what it needs at run time, out of the tree npm ci has
# just installed on this platform; nothing is installed a second time (P-23, P-83). The worker's bundle
# imports `sharp`, whose native binary and libvips are copied here; web and app get an empty directory, so
# that the runtime stage copies the same path for every service.
RUN if [ "$SERVICE" = "worker" ]; then \
      node tools/image/natives.ts sharp /natives; \
    else \
      mkdir -p /natives/node_modules; \
    fi

# `pg_dump` and `pg_restore` with their own `libpq`, for `ops`; an empty directory for every other service, so that
# the runtime stage copies the same path for each. Alpine 3.24 packages PostgreSQL up to 18, whose `pg_dump`
# refuses a server of 19.
FROM ${POSTGRES_IMAGE} AS postgres-programs
ARG SERVICE
RUN mkdir -p /programs/bin /programs/lib \
 && if [ "$SERVICE" = "ops" ]; then \
      cp /usr/local/bin/pg_dump /usr/local/bin/pg_restore /programs/bin/ \
      && cp -P /usr/local/lib/libpq.so.5* /programs/lib/; \
    fi

FROM ${NODE_IMAGE} AS runtime
ARG SERVICE
# The day of the build, given by CI. A layer is reused from the build cache while its text and the values
# it names are the same, so without the day the upgrades below stayed those of the day the cache was made:
# the scan of 2026-12-05 found packages whose fixes the distribution had already published. Naming the
# day here makes a cached layer of upgrades at most a day old.
ARG PATCHED_ON=unset
# The package managers are not needed to run a service; without them the image holds less to patch.
RUN echo "packages upgraded on ${PATCHED_ON}" \
 && apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# The programs the copies are made and restored with (docs/slices/P1-20.md), in the image of `ops` alone. The
# libraries `libpq` and the two programs are linked with come from this image's own distribution, so that its
# upgrades and its scan reach them. Asking each its version stops the build when one of them is missing.
COPY --from=postgres-programs /programs /usr/local
RUN if [ "$SERVICE" = "ops" ]; then \
      apk add --no-cache krb5-libs libldap libssl3 libcrypto3 lz4-libs zstd-libs zlib \
      && pg_dump --version && pg_restore --version; \
    fi
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080
WORKDIR /srv
COPY --from=build /repo/apps/${SERVICE}/package.json ./package.json
COPY --from=build /repo/apps/${SERVICE}/dist ./dist
# Empty for web and app; for the worker, `sharp` and the packages it loads, found by the bundle in dist/.
COPY --from=build /natives/node_modules ./node_modules
# The two file stores (docs/slices/P0-07.md, decision 9). The images run as `node` on a read-only root, and
# an empty named volume takes the owner of the image's directory at its first mount: made here and given
# to `node`, a volume mounted on either starts writable by the service.
# The third is where `ops backup` writes, mounted in `backup` and `restore` alone.
RUN mkdir -p /var/lib/platform/files/private /var/lib/platform/files/public /var/lib/platform/backups \
 && chown -R node:node /var/lib/platform
# The commit CI built, which the manifest of a copy names. Last, so that no layer above is built again for it.
ARG COMMIT=
ENV PLATFORM_COMMIT=${COMMIT}
USER node
EXPOSE 8080
HEALTHCHECK NONE
# An entry point and no command: a service starts with no word after the image's name, and a one-shot
# tool takes its command from the words a compose file or `docker run` gives it (`ops migrate --keys`).
ENTRYPOINT ["node", "."]

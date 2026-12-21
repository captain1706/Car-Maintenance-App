# syntax=docker/dockerfile:1
#
# Car Tracker: PocketBase + the PWA in one image.
# Built locally on the homelab with `docker compose up -d --build` (no registry).

# Pinned PocketBase release. To upgrade: read the PocketBase changelog, change
# this (and the copy in docker-compose.yml), then run ./update.sh.
ARG PB_VERSION=0.40.6
ARG ALPINE_VERSION=3.24

# ---- stage 1: download and verify the PocketBase binary ----
FROM alpine:${ALPINE_VERSION} AS download
ARG PB_VERSION
ARG TARGETARCH
# busybox in Alpine already has wget (with TLS), unzip and sha256sum
WORKDIR /tmp/pb
RUN set -eux; \
    arch="${TARGETARCH:-amd64}"; \
    zip="pocketbase_${PB_VERSION}_linux_${arch}.zip"; \
    base="https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}"; \
    wget -q "${base}/${zip}"; \
    wget -q "${base}/checksums.txt"; \
    grep " ${zip}\$" checksums.txt | sha256sum -c -; \
    unzip -q "${zip}" pocketbase; \
    chmod +x pocketbase; \
    ./pocketbase --version

# ---- stage 2: runtime ----
FROM alpine:${ALPINE_VERSION}
ARG PB_VERSION
LABEL org.opencontainers.image.title="car-tracker" \
      org.opencontainers.image.description="Car maintenance tracker (PocketBase ${PB_VERSION} + PWA)"

RUN addgroup -S -g 1000 pb \
 && adduser -S -D -H -u 1000 -G pb pb \
 && mkdir -p /pb/pb_data \
 && chown pb:pb /pb/pb_data

COPY --from=download /tmp/pb/pocketbase /pb/pocketbase
# Schema migrations run automatically on every start.
COPY pb_migrations /pb/pb_migrations
# The PWA, served by PocketBase at /
COPY pb_public /pb/pb_public
# Small server hooks (e.g. no stale app files after an update)
COPY pb_hooks /pb/pb_hooks

USER pb
WORKDIR /pb
EXPOSE 8090
VOLUME /pb/pb_data

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8090/api/health || exit 1

ENTRYPOINT ["/pb/pocketbase"]
CMD ["serve", "--http=0.0.0.0:8090", "--dir=/pb/pb_data", "--migrationsDir=/pb/pb_migrations", "--publicDir=/pb/pb_public", "--hooksDir=/pb/pb_hooks"]

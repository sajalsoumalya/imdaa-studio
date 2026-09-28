FROM node:22-bookworm-slim

# Build argument to force cache bust on each deploy
# CACHE_BUST: 2026-08-17T19:15:00Z
ARG BUILD_DATE=unknown
ARG GIT_COMMIT=unknown
LABEL build.date=${BUILD_DATE}
LABEL git.commit=${GIT_COMMIT}
ENV BUILD_DATE=${BUILD_DATE}
ENV GIT_COMMIT=${GIT_COMMIT}

# Install Python with minimal footprint
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
    && apt-get clean && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

WORKDIR /app

# Python libs from requirements.txt so there is one source of truth.
# Copied on its own, before the app code, so editing a .py file does not
# reinstall the whole scientific stack.
#
# NOTE: --no-deps was removed deliberately. shapely and pyogrio need their own
# transitive dependencies (certifi, packaging) and will import-fail without
# them. The flag was only ever safe because the previous five packages happened
# to depend on nothing but numpy.
COPY python/requirements.txt ./python/requirements.txt
RUN pip3 install --no-cache-dir --break-system-packages --upgrade pip && \
    pip3 install --no-cache-dir --break-system-packages -r python/requirements.txt && \
    python3 -c "import xarray, pandas, netCDF4, scipy, numpy, shapely, pyogrio, ee, google.auth; print('python deps ok')"

# Copy frontend FIRST so changes invalidate npm install cache too
COPY frontend/ ./frontend/

# Node setup
COPY app/package*.json ./app/
RUN cd app && npm cache clean --force && (npm ci --omit=dev --no-audit --prefer-offline || (rm -f package-lock.json && npm cache clean --force && npm install --production --no-audit --prefer-offline))

COPY app/ ./app/
COPY python/ ./python/
COPY correction/ ./correction/
COPY scripts/ ./scripts/
COPY docs/ ./docs/
COPY units.json ./

# Create non-root user
RUN groupadd --gid 1001 appuser && \
    useradd --uid 1001 --gid appuser --shell /bin/sh --create-home appuser

# Create storage directories and hand ownership to appuser
RUN mkdir -p /app/app/storage/settings /app/app/storage/users /app/app/storage/global /app/app/storage/tmp && \
    chown -R appuser:appuser /app

# Persist node registrations, settings, and user data across container restarts
VOLUME ["/app/app/storage"]

# Create an entrypoint script to ensure proper permissions on mounted volumes
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh
ENTRYPOINT ["/docker-entrypoint.sh"]

ENV PORT=3000
ENV PYTHON_BIN=python3

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER appuser

CMD ["node", "app/server.js"]

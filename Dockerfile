FROM node:20-bullseye

# Build argument to force cache bust on each deploy
# CACHE_BUST: 2026-08-17T19:15:00Z
ARG BUILD_DATE=unknown
ARG GIT_COMMIT=unknown
LABEL build.date=${BUILD_DATE}
LABEL git.commit=${GIT_COMMIT}
ENV BUILD_DATE=${BUILD_DATE}
ENV GIT_COMMIT=${GIT_COMMIT}

# Install Python with minimal footprint
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    && apt-get clean && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

# Install Python libs with no cache
RUN pip3 install --no-cache-dir --no-deps \
    xarray pandas netCDF4 scipy numpy

WORKDIR /app

# Copy frontend FIRST so changes invalidate npm install cache too
COPY frontend/ ./frontend/

# Node setup
COPY app/package*.json ./app/
RUN cd app && npm cache clean --force && (npm ci --omit=dev --no-audit --prefer-offline || (rm -f package-lock.json && npm cache clean --force && npm install --production --no-audit --prefer-offline))

COPY app/ ./app/
COPY python/ ./python/
COPY correction/ ./correction/
COPY units.json ./

# Create storage directories (will be overwritten by volume mount in production)
RUN mkdir -p /app/app/storage/settings /app/app/storage/users /app/app/storage/global && \
    chmod -R 777 /app/app/storage

ENV PORT=3000
ENV PYTHON_BIN=python3

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run as root to ensure write access to mounted volumes
USER root

CMD ["node", "app/server.js"]

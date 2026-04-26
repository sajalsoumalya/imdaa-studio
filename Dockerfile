FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_VERSION=20

# Install system dependencies
RUN apt-get update && apt-get install -y \
    curl \
    python3 \
    python3-pip \
    && curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash - \
    && apt-get install -y nodejs \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Install Python data stack
RUN pip3 install --no-cache-dir \
    xarray pandas netCDF4 scipy numpy

# ── App Setup ─────────────────────────────────────────────────────────────────
WORKDIR /app

# Install Node dependencies
COPY app/package*.json ./app/
RUN cd app && npm install --production

# Copy application code
COPY app/ ./app/
COPY pwa/ ./pwa/
COPY python/ ./python/

# Create required directories
RUN mkdir -p app/uploads app/outputs

# ── Runtime ───────────────────────────────────────────────────────────────────
ENV PORT=3000
ENV MODE=online
ENV PYTHON_BIN=python3

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/api/health || exit 1

CMD ["node", "app/server.js"]

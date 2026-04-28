FROM node:20-bullseye

# Install Python (minimal)
RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Install Python libs
RUN pip3 install --no-cache-dir \
    xarray pandas netCDF4 scipy numpy

WORKDIR /app

# Node setup
COPY app/package*.json ./app/
RUN cd app && npm install --production

COPY app/ ./app/
COPY pwa/ ./pwa/
COPY python/ ./python/
COPY correction/ ./correction/
COPY units.json ./

RUN mkdir -p app/uploads app/outputs

ENV PORT=3000
ENV PYTHON_BIN=python3

EXPOSE 3000

CMD ["node", "app/server.js"]

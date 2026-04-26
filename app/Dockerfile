FROM node:20-alpine

# Install Python + pip + xarray stack
RUN apk add --no-cache python3 py3-pip gcc musl-dev libffi-dev hdf5-dev netcdf-dev

WORKDIR /app

# Node deps
COPY package.json .
RUN npm install --omit=dev

# Python deps
COPY /python/requirements.txt /python/requirements.txt
RUN pip3 install --break-system-packages -r /python/requirements.txt

COPY . .

EXPOSE 3000
CMD ["node", "server.js"]

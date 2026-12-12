FROM mirror.gcr.io/library/node:22-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.mjs ./
CMD ["node", "server.mjs"]

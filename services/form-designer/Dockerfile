FROM node:20.14.0-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund --registry=https://registry.npmjs.org --replace-registry-host=always
COPY server.mjs components.sql ./
USER node
CMD ["node","server.mjs"]

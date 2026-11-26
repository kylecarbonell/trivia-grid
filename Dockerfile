# ---- build: compile client (static assets) and server (TypeScript) ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
COPY mcp/package.json mcp/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# ---- runtime: one Node process serves the API, websockets, and both UIs ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/client/dist ./client/dist
ENV CLIENT_DIR=/app/client/dist
EXPOSE 3000
USER node
CMD ["node", "server/dist/index.js"]

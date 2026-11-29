# Stage 1: build the React + Vite application
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm run build

# Stage 2: serve with nginx (static SPA + reverse proxy for /api, /ws and SSE)
FROM nginx:1.27-alpine
COPY nginx/default.conf nginx/security-headers.inc /etc/nginx/conf.d/
COPY --from=build /app/dist /usr/share/nginx/html
COPY manifest.webmanifest sw.js icon-192.png icon-512.png /usr/share/nginx/html/
RUN sed -i 's/^types {$/types {\n    application\/manifest+json webmanifest;/' /etc/nginx/mime.types
EXPOSE 80

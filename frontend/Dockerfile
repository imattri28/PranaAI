# Stage 1: Build the React + Vite application
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: Serve production bundle with Nginx
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
# Copy PWA files directly from build context (available during build)
COPY manifest.webmanifest sw.js icon-192.png icon-512.png /usr/share/nginx/html/
RUN sed -i 's/^types {$/types {\n    application\/manifest+json webmanifest;/' /etc/nginx/mime.types
EXPOSE 80

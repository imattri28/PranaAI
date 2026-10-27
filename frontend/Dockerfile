FROM nginx:alpine
COPY index.html manifest.webmanifest sw.js icon-192.png icon-512.png /usr/share/nginx/html/
RUN sed -i 's/^types {$/types {\n    application\/manifest+json webmanifest;/' /etc/nginx/mime.types
EXPOSE 80

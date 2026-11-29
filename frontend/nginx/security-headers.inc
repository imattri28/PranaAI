# Included in EVERY location: nginx drops server-level add_header directives in any location that
# declares its own add_header, so the security headers must be repeated where caching headers are set.
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;   # ignored over plain HTTP
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options DENY always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Permissions-Policy "geolocation=(self), camera=(self), microphone=(self)" always;
# Map tiles from OpenStreetMap, Leaflet from unpkg for the legacy emergency screens.
add_header Content-Security-Policy "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://unpkg.com; script-src 'self' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" always;

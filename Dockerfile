# Slopefinder (Lawinen-Panorama): static app served by unprivileged nginx on port 8080.
# The terrain tiles are data, not code: they are mounted at /usr/share/nginx/html/tiles
# (see docker-compose.yml), so adding areas needs no new image.
FROM nginxinc/nginx-unprivileged:1.31.7-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/headers.inc /etc/nginx/conf.d/headers.inc
COPY index.html info.html inception.html style.css sw.js manifest.webmanifest favicon.svg apple-touch-icon.png icon-192.png icon-512.png /usr/share/nginx/html/
COPY js /usr/share/nginx/html/js
# EAWS problem pictograms, if downloaded (see icons/problems/README.md)
COPY icons /usr/share/nginx/html/icons

EXPOSE 8080
# Traefik routes only to healthy containers: check every 2 s while starting, so restarts are short
HEALTHCHECK --interval=60s --timeout=5s --retries=3 --start-period=30s --start-interval=2s \
  CMD wget -q --spider http://127.0.0.1:8080/ || exit 1

# Security headers. Included in the server block and in every location that sets its own
# headers: nginx drops server-level add_header lines in a location with any add_header.
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Permissions-Policy "geolocation=(self), camera=(), microphone=()" always;
# external data the app reads: AWS terrain tiles, EAWS bulletins and regions, Overpass peak names (2 servers),
# OpenTopoMap tiles for the map view (img in the page, fetch in the service worker)
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.tile.opentopomap.org; connect-src 'self' https://s3.amazonaws.com https://static.avalanche.report https://regions.avalanches.org https://overpass-api.de https://maps.mail.ru https://*.tile.opentopomap.org; frame-ancestors 'none'; base-uri 'self'; form-action 'none'" always;

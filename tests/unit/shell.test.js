import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = name => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

// A module missing in one of these places works locally but breaks the app offline or on the server.
test('every module the page imports is shipped: offline shell, Docker image, no stale cache', () => {
  const modules = [...read('index.html').matchAll(/from '\.\/(js\/[\w-]+\.js)'/g)].map(m => m[1]);
  expect(modules).toContain('js/risk.js');
  for (const file of modules) expect(read('sw.js')).toContain(`'${file}'`);
  expect(read('Dockerfile')).toMatch(/^COPY js \/usr\/share\/nginx\/html\/js$/m);
  expect(read('.dockerignore')).toMatch(/^!js\/\n!js\/\*\*$/m);
  expect(read('deploy/nginx.conf')).toContain('location ~ ^/(index\\.html|sw\\.js|js/.+\\.js)$');
});

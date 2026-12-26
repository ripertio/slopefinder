import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const url = name => new URL(`../../${name}`, import.meta.url), read = name => readFileSync(url(name), 'utf8');
const modules = readdirSync(url('js')).map(name => `js/${name}`);

// A file missing in one of these places works locally but breaks the app offline or on the server.
test('style.css and all modules are shipped: offline shell, Docker image, no stale cache', () => {
  for (const file of ['info.html', 'inception.html', 'style.css', ...modules]) expect(read('sw.js')).toContain(`'${file}'`);
  expect(read('Dockerfile')).toMatch(/^COPY index\.html info\.html inception\.html style\.css .*\/usr\/share\/nginx\/html\/$/m);
  expect(read('Dockerfile')).toMatch(/^COPY js \/usr\/share\/nginx\/html\/js$/m);
  expect(read('.dockerignore')).toMatch(/^!style\.css$/m);
  expect(read('.dockerignore')).toMatch(/^!info\.html$/m);
  expect(read('.dockerignore')).toMatch(/^!inception\.html$/m);
  expect(read('.dockerignore')).toMatch(/^!js\/\n!js\/\*\*$/m);
  expect(read('deploy/nginx.conf')).toContain('location ~ ^/(index\\.html|info\\.html|inception\\.html|style\\.css|sw\\.js|js/.+\\.js)$');
});

test('the offline shell lists only files that exist', () => {
  const [, list] = read('sw.js').match(/const SHELL_FILES = \[([^\]]+)\]/);
  for (const [, file] of list.matchAll(/'([^']+)'/g)) expect(existsSync(url(file)), file).toBe(true);
});

test('imports between the modules have no cycles', () => {
  const imports = Object.fromEntries(modules.map(file =>
    [file, [...read(file).matchAll(/from '\.\/([\w-]+\.js)'/g)].map(m => `js/${m[1]}`)]));
  const visit = (file, path) => {
    expect(path, 'import cycle').not.toContain(file);
    for (const next of imports[file]) visit(next, [...path, file]);
  };
  for (const file of modules) visit(file, []);
});

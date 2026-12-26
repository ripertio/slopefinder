import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';

// Runs scripts/deploy.sh in an empty folder with stand-ins for every program that reaches outside.
const SCRIPT = fileURLToPath(new URL('../../scripts/deploy.sh', import.meta.url));
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deploy-test-'));
  for (const d of ['bin', 'scripts', 'tiles']) mkdirSync(join(dir, d));
  copyFileSync(SCRIPT, join(dir, 'scripts/deploy.sh'));
  writeFileSync(join(dir, 'scripts/deploy.local'), 'HOST=test.invalid\nDIR=/srv/test\n');
  writeFileSync(join(dir, 'tiles/manifest.json'), '{}');
  program('git', 'case "$1" in rev-parse) echo abc123;; esac'); // clean, HEAD = origin/main
  for (const name of ['ssh', 'rsync']) program(name, `echo "${name} $*" >> "${dir}/server.log"`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function program(name, body) {
  writeFileSync(join(dir, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}
function deploy(...args) {
  const r = spawnSync('/bin/sh', [join(dir, 'scripts/deploy.sh'), ...args],
    { encoding: 'utf8', env: { PATH: `${dir}/bin:/usr/bin:/bin` } });
  const log = join(dir, 'server.log');
  return { ...r, server: existsSync(log) ? readFileSync(log, 'utf8') : '' };
}

test('deploys when the tests passed on GitHub for this commit', () => {
  program('gh', `echo "$*" > "${dir}/gh.log"; echo "completed success"`);
  const r = deploy();
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  expect(r.server).toContain('docker compose up');
  expect(readFileSync(join(dir, 'gh.log'), 'utf8')).toContain('--commit abc123');
});

test.each([
  ['failed', 'echo "completed failure"', /failure/],
  ['are still running', 'echo "in_progress "', /in_progress/],
  ['never ran', 'true', /No test run/],
  ['cannot be checked', 'echo "not logged in" >&2; exit 4', /not logged in[^]*Cannot check/],
])('does not touch the server when the tests %s', (_, gh, message) => {
  program('gh', gh);
  const r = deploy();
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(message);
  expect(r.server).toBe('');
});

test('--tiles copies only data and needs no test run', () => {
  program('gh', 'exit 1');
  const r = deploy('--tiles');
  expect(r.status).toBe(0);
  expect(r.server).toMatch(/^(rsync .*\n)+$/);
});

// the manifest carries the tile version: nobody may see the new version while the old tiles are still there
test.each([['--tiles'], []])('the tile manifest is copied after all tiles, old tiles are removed last (%s)', (...args) => {
  program('gh', 'echo "completed success"');
  const copies = deploy(...args).server.split('\n').filter(line => line.startsWith('rsync'));
  expect(copies).toHaveLength(2);
  expect(copies[0]).toContain('--exclude=/manifest.json');
  expect(copies[0]).not.toContain('--delete');
  expect(copies[1]).toContain('--delete');
  expect(copies[1]).not.toContain('--exclude');
});

test('an imprint that still has placeholders does not go live', () => {
  program('gh', 'echo "completed success"');
  writeFileSync(join(dir, 'info.html'), '<p>[[PLATZHALTER]]</p>');
  const r = deploy();
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/info\.html.*\[\[/);
  expect(r.server).toBe('');
  expect(deploy('--tiles').status).toBe(0); // data only
  writeFileSync(join(dir, 'info.html'), '<p>Name</p>');
  expect(deploy().status).toBe(0);
});

// gh with a run that appears on the third question and is finished once it has been watched
function slowRun(conclusion) {
  program('sleep', 'true');
  program('gh', `cd "${dir}"
case "$*" in
  "run watch 42"*) touch watched ;;
  *databaseId*) echo x >> asked; [ "$(wc -l < asked)" -lt 3 ] || echo 42 ;;
  *) if [ -f watched ]; then echo "completed ${conclusion}"; else echo "in_progress "; fi ;;
esac`);
}

test('--wait waits for the test run, then deploys', () => {
  slowRun('success');
  const r = deploy('--wait');
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
  expect(r.server).toContain('docker compose up');
});

test('--wait does not deploy when the tests fail in the end', () => {
  slowRun('failure');
  const r = deploy('--wait');
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/did not pass/);
  expect(r.server).toBe('');
});

test('--wait gives up when no test run appears', () => {
  program('sleep', 'true');
  program('gh', 'true');
  const r = deploy('--wait');
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/No test run/);
  expect(r.server).toBe('');
});

test('an unknown option does nothing', () => {
  program('gh', 'echo "completed success"');
  const r = deploy('--wiat');
  expect(r.status).toBe(1);
  expect(r.stderr).toMatch(/--wiat/);
  expect(r.server).toBe('');
});

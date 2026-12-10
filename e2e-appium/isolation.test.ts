import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { verifiedBaseline } from './isolation.js';

const directory = mkdtempSync(join(tmpdir(), 'eva3-isolation-test-'));
const row = { id: '0ae4a461-95e1-48a9-a344-50fd3fbef473', deleted: false, revision: 3 };
const uid = 'synthetic-test-uid';
const uidHash = createHash('sha256').update(uid).digest('hex');
const remote = join(directory, 'remote.json');
const prior = join(directory, 'prior.json');

function write(path: string, rows: typeof row[], owner = uidHash, timestamp = new Date().toISOString()) {
  writeFileSync(path, JSON.stringify({ uidHash: owner, checkedAt: timestamp, rows }));
}

before(() => {
  process.env.EVA3_TEST_EMAIL = 'synthetic@example.test';
  process.env.EVA3_TEST_PASSWORD = 'synthetic-only';
  process.env.EVA3_TEST_UID = uid;
  process.env.EVA3_REMOTE_BASELINE_PATH = remote;
});

after(() => {
  for (const file of [remote, prior]) if (existsSync(file)) unlinkSync(file);
  rmdirSync(directory);
});

test('first run accepts only a recent baseline for the same UID with zero rows', () => {
  delete process.env.EVA3_PRIOR_INVENTORY_PATH;
  write(remote, []);
  assert.deepEqual(verifiedBaseline().rows, []);
  write(remote, [row]);
  assert.throws(verifiedBaseline, /cero filas/);
  write(remote, [], 'different-uid');
  assert.throws(verifiedBaseline, /no coincide con el UID/);
  write(remote, [], uidHash, '2020-01-01T00:00:00.000Z');
  assert.throws(verifiedBaseline, /últimos 30 minutos/);
});

test('second run rejects changes to revisions, deletion markers or the set of UUIDs', () => {
  process.env.EVA3_PRIOR_INVENTORY_PATH = prior;
  write(prior, [row]);
  write(remote, [row]);
  assert.deepEqual(verifiedBaseline().rows, [row]);
  for (const changed of [[], [{ ...row, revision: 4 }], [{ ...row, deleted: true }], [row, row]]) {
    write(remote, changed);
    assert.throws(verifiedBaseline);
  }
});

test('reuses a committed EVA3-03 fixture only while its exact row is active', () => {
  process.env.EVA3_PRIOR_INVENTORY_PATH = prior;
  const creationRecovery = {
    title: 'EVA3-APPIUM-03-98cf24fa-5d37-4f7c-bb1f-d9ca1f004e11',
    remoteId: row.id,
  };
  const manifest = { uidHash, checkedAt: new Date().toISOString(), rows: [row], creationRecovery };
  writeFileSync(prior, JSON.stringify(manifest));
  write(remote, [row]);
  assert.deepEqual(verifiedBaseline().creationRecovery, creationRecovery);
  const deleted = { ...row, deleted: true };
  writeFileSync(prior, JSON.stringify({ ...manifest, rows: [deleted] }));
  write(remote, [deleted]);
  assert.throws(verifiedBaseline, /no coincide con el inventario autorizado/);
});

test('simple mode captures its baseline after sync without requiring a manual file', () => {
  process.env.EVA3_SIMPLE_ISOLATION = '1';
  try {
    const beforeFile = readFileSync(prior, 'utf8');
    const result = verifiedBaseline();
    assert.equal(result.uidHash, uidHash);
    assert.deepEqual(result.rows, []);
    assert.equal(readFileSync(prior, 'utf8'), beforeFile);
  } finally { delete process.env.EVA3_SIMPLE_ISOLATION; }
});

test('simple mode rejects missing owner credentials', () => {
  process.env.EVA3_SIMPLE_ISOLATION = '1';
  const previous = process.env.EVA3_TEST_UID;
  try {
    delete process.env.EVA3_TEST_UID;
    assert.throws(verifiedBaseline, /cuenta temporal/);
  } finally { process.env.EVA3_TEST_UID = previous; delete process.env.EVA3_SIMPLE_ISOLATION; }
});

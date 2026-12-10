import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArguments, processUsers } from './set-authenticated-role.mjs';

function fakeAuth() {
  const records = new Map([
    ['user-1', { uid: 'user-1', email: 'usuario1@ejemplo.com', customClaims: { tier: 'demo', role: 'old' } }],
    ['user-2', { uid: 'user-2', email: 'usuario2@ejemplo.com', customClaims: { role: 'authenticated', demo: true } }]
  ]);
  const writes = []; const pages = [];
  return {
    writes, records, pages,
    async listUsers(size, token) {
      pages.push([size, token]);
      return token ? { users: [records.get('user-2')] } : { users: [records.get('user-1')], pageToken: 'next' };
    },
    async getUser(uid) { return records.get(uid); },
    async setCustomUserClaims(uid, claims) { writes.push([uid, claims]); records.set(uid, { ...records.get(uid), customClaims: claims }); }
  };
}

test('requires explicit write mode, project and target; defaults to help', () => {
  assert.deepEqual(parseArguments([]), { help: true });
  assert.throws(() => parseArguments(['--apply', '--project', 'demo-project']));
  assert.throws(() => parseArguments(['--apply', '--all', '--uid', 'x', '--project', 'demo-project']));
  assert.throws(() => parseArguments(['--list', '--apply', '--project', 'demo-project']));
  assert.throws(() => parseArguments(['--list', '--project', 'demo-project', '--secret']));
  assert.equal(parseArguments(['--apply', '--all', '--project', 'demo-project']).apply, true);
});

test('lists every page and only returns email, UID and claim status without writing', async () => {
  const auth = fakeAuth(); const result = await processUsers(auth, {});
  assert.equal(auth.pages.length, 2); assert.equal(auth.writes.length, 0);
  assert.equal(result.rows.length, 2);
  assert.deepEqual(Object.keys(result.rows[0]), ['correo', 'uid', 'claim']);
  assert.equal(result.rows[0].claim, 'otro valor');
});

test('preserves fresh existing claims, confirms writes and skips already assigned users', async () => {
  const auth = fakeAuth(); const original = auth.getUser;
  auth.getUser = async uid => ({ ...await original(uid), customClaims: { ...(await original(uid)).customClaims, newer: true } });
  const result = await processUsers(auth, { apply: true });
  assert.equal(result.failures, 0); assert.equal(auth.writes.length, 1);
  assert.deepEqual(auth.writes[0], ['user-1', { tier: 'demo', role: 'authenticated', newer: true }]);
  await processUsers(auth, { apply: true }); assert.equal(auth.writes.length, 1);
});

test('adds the role when no custom claims exist and can target a single UID', async () => {
  const auth = fakeAuth(); auth.records.set('user-1', { uid: 'user-1' });
  const result = await processUsers(auth, { apply: true, uids: ['user-1'] });
  assert.deepEqual(auth.writes, [['user-1', { role: 'authenticated' }]]);
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].correo, '(sin correo)');
});

test('rejects missing targets before writing any user', async () => {
  const auth = fakeAuth();
  await assert.rejects(processUsers(auth, { apply: true, uids: ['user-1', 'missing'] }));
  assert.equal(auth.writes.length, 0);
});

test('reports failed writes without exposing SDK error details', async () => {
  const auth = fakeAuth(); auth.setCustomUserClaims = async () => { throw new Error('SENSITIVE_ERROR_EXAMPLE'); };
  const result = await processUsers(auth, { apply: true });
  assert.equal(result.failures, 1);
  assert.equal(JSON.stringify(result).includes('SENSITIVE_ERROR_EXAMPLE'), false);
  assert.equal(result.rows[0].claim, 'ERROR: asignación no confirmada');
});

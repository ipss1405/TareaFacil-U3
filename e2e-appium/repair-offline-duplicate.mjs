import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = new URL('./.private/', import.meta.url);
const app = 'cl.ipss.tareafacil';
const serial = 'emulator-5554';
const file = 'shared_prefs/CapacitorStorage.xml';
const adbExe = join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const hash = value => createHash('sha256').update(value).digest('hex');
const adb = (args, input) => execFileSync(adbExe, args, {
  input, timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'],
});
const command = cmd => adb(['-s', serial, 'shell', cmd]).toString('utf8').trim();
const readDevice = () => adb(['-s', serial, 'exec-out', 'run-as', app, 'cat', file]);
const entity = { '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const decode = s => s.replace(/&(?:quot|apos|lt|gt|amp);/g, e => entity[e]);
const encode = s => s.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]);
const readPrivate = name => JSON.parse(readFileSync(new URL(name, base), 'utf8'));

function guardDevice() {
  const devices = adb(['devices']).toString('utf8').trim().split(/\r?\n/).slice(1);
  assert.deepEqual(devices.map(s => s.trim().replace(/\s+/g, ' ')), [`${serial} device`]);
  assert.equal(command('getprop ro.boot.qemu.avd_name'), 'Pixel_7');
  assert.equal(command('getprop ro.build.version.sdk'), '35');
  assert.equal(command('cmd connectivity airplane-mode'), 'enabled');
  assert.equal(command('settings get global wifi_on'), '0');
  assert.equal(command('settings get global mobile_data'), '0');
  assert.match(command('dumpsys connectivity'), /^Active default network:\s*none\s*$/m);
  assert.equal(command(`pidof ${app} || true`), '');
  assert.equal(command(`ps -A -o NAME | grep -E '^cl[.]ipss[.]tareafacil(:|$)' || true`), '');
  assert.equal(command(`run-as ${app} sh -c 'if test -e ${file}.bak; then echo backup-present; fi'`), '');
}

function readPrefs(bytes) {
  const xml = bytes.toString('utf8');
  assert.ok(Buffer.from(xml, 'utf8').equals(bytes));
  const match = [...xml.matchAll(/<string name="tareafacil_tasks">([\s\S]*?)<\/string>/g)];
  assert.equal(match.length, 1);
  const get = key => decode(xml.match(new RegExp(`<string name="${key}">([\\s\\S]*?)</string>`))?.[1] ?? '');
  return { xml, match: match[0], tasks: JSON.parse(decode(match[0][1])),
    users: JSON.parse(get('tareafacil_users')), session: get('tareafacil_current_user_id') };
}

const report = { startedAt: new Date().toISOString(), result: 'blocked', committed: false };
let stage = 'guard-device';
let evidence;
try {
  guardDevice();
  stage = 'identify-local-duplicate';
  const incident = readPrivate('incidencia-duplicado-2026-12-08.json');
  const proof = readPrivate('cuenta-appium.json');
  const prior = readPrivate('reanudacion-d3553605-1e58-4d61-8dc2-3c2b37e8c96a.json');
  const bytes = readDevice();
  const old = readPrefs(bytes);
  const user = old.users.filter(item => item.id === old.session);
  assert.equal(user.length, 1);
  assert.equal(hash(user[0].remoteUserId), incident.uidHash);
  assert.equal(proof.uidHash, incident.uidHash);
  assert.equal(prior.uidHash, incident.uidHash);
  assert.equal(prior.creationRecovery.remoteId, incident.originalRemoteId);
  assert.equal(incident.status, 'pending-no-remote-revision');
  assert.equal(old.tasks.length, 20);
  assert.equal(old.tasks.filter(row => row.userId === old.session).length, 2);
  assert.equal(new Set(old.tasks.map(row => row.remoteId)).size, 20);
  assert.equal(new Set(old.tasks.map(row => row.id)).size, 20);
  const original = old.tasks.find(row => row.remoteId === incident.originalRemoteId);
  const duplicate = old.tasks.find(row => row.remoteId === incident.duplicateRemoteId);
  assert.ok(original && duplicate && original.remoteId !== duplicate.remoteId);
  assert.equal(original.userId, old.session);
  assert.equal(duplicate.userId, old.session);
  assert.equal(original.title, prior.creationRecovery.title);
  assert.equal(original.syncStatus, 'synced');
  assert.equal(original.remoteRevision, 1);
  assert.ok(!original.deletedAt);
  assert.equal(duplicate.title, prior.creationRecovery.title);
  assert.equal(duplicate.id, incident.duplicateLocalId);
  assert.equal(duplicate.createdAt, incident.createdAt);
  assert.equal(duplicate.syncStatus, 'pending');
  assert.equal(duplicate.remoteRevision == null, true);
  assert.equal(duplicate.description, 'Descripción sintética para comprobación offline');
  assert.ok(!duplicate.deletedAt);
  const kept = old.tasks.filter(row => row.remoteId !== duplicate.remoteId);
  assert.equal(kept.length, 19);
  assert.ok(kept.every(row => row.syncStatus === 'synced'));

  stage = 'verified-backup';
  const backupId = `respaldo-duplicado-${randomUUID()}`;
  const backupDir = fileURLToPath(new URL(backupId + '/', base));
  mkdirSync(backupDir);
  const backupFile = join(backupDir, 'CapacitorStorage.xml');
  writeFileSync(backupFile, bytes, { flag: 'wx', mode: 0o600 });
  const beforeHash = hash(bytes);
  assert.equal(hash(readFileSync(backupFile)), beforeHash);
  assert.equal(hash(readDevice()), beforeHash);
  report.backup = { privateRef: backupId, bytes: bytes.length, sha256: beforeHash, verified: true };
  report.precondition = { ownerMatches: true, rowMatchedByBothIds: true, pending: true, hasRemoteRevision: false, total: 20 };

  stage = 'verify-candidate';
  const originalTag = old.match[0];
  const start = old.match.index;
  const end = start + originalTag.length;
  const candidate = Buffer.from(
    old.xml.slice(0, start) + `<string name="tareafacil_tasks">${encode(JSON.stringify(kept))}</string>` + old.xml.slice(end), 'utf8',
  );
  const verified = readPrefs(candidate);
  assert.deepEqual(verified.tasks, kept);
  const mask = prefs => prefs.xml.slice(0, prefs.match.index) + prefs.xml.slice(prefs.match.index + prefs.match[0].length);
  assert.equal(mask(verified), mask(old));
  const afterHash = hash(candidate);
  const permissions = command(`run-as ${app} stat -c %a:%u:%g ${file}`);
  assert.match(permissions, /^660:\d+:\d+$/);
  const context = command(`run-as ${app} ls -Zd ${file}`).split(/\s+/)[0];
  assert.match(context, /^u:object_r:app_data_file:/);

  stage = 'apply-local-only';
  const temp = `shared_prefs/.eva3-${randomUUID()}.tmp`;
  function stageFile(contents, expectedHash) {
    adb(['-s', serial, 'shell', '-T', `run-as ${app} sh -c 'set -C; umask 077; cat > ${temp} && chmod 660 ${temp}'`], contents);
    assert.equal(command(`run-as ${app} sha256sum ${temp}`).split(/\s+/)[0], expectedHash);
    assert.equal(command(`run-as ${app} stat -c %a:%u:%g ${temp}`), permissions);
    assert.equal(command(`run-as ${app} ls -Zd ${temp}`).split(/\s+/)[0], context);
  }
  stageFile(candidate, afterHash);
  guardDevice();
  assert.equal(hash(readDevice()), beforeHash);
  command(`run-as ${app} mv -f ${temp} ${file}`);
  report.committed = true;

  stage = 'verified-after-commit';
  try {
    guardDevice();
    const actual = readDevice();
    assert.equal(hash(actual), afterHash);
    const parsed = readPrefs(actual);
    assert.deepEqual(parsed.tasks, kept);
    assert.deepEqual(parsed.tasks.find(row => row.remoteId === original.remoteId), original);
    assert.equal(mask(parsed), mask(old));
    assert.equal(command(`run-as ${app} stat -c %a:%u:%g ${file}`), permissions);
    assert.equal(command(`run-as ${app} ls -Zd ${file}`).split(/\s+/)[0], context);
  } catch {
    stage = 'rollback-from-verified-backup';
    guardDevice();
    stageFile(readFileSync(backupFile), beforeHash);
    command(`run-as ${app} mv -f ${temp} ${file}`);
    assert.equal(hash(readDevice()), beforeHash);
    report.committed = false;
    report.rolledBack = true;
    throw new Error('post-verification-failed');
  }
  report.result = 'verified-local-removal';
  report.after = { sha256: afterHash, total: 19, originalUnchanged: true,
    priorRowsUnchanged: 18, otherPreferencesUnchanged: true, pending: 0, offline: true };
} catch {
  report.stage = stage;
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  evidence = fileURLToPath(new URL(`../evidencias-appium/android-15/ejecuciones/d3553605-1e58-4d61-8dc2-3c2b37e8c96a/intervencion-${randomUUID()}/`, import.meta.url));
  mkdirSync(evidence, { recursive: true });
  writeFileSync(join(evidence, 'results.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ ...report, evidence }));
}

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appId, caseScope, credentials, serial, simpleIsolation } from './environment.js';

type Row = { id: string; deleted: boolean; revision: number };
type LocalTask = {
  id: number; userId: string; remoteId: string; remoteRevision: number;
  deletedAt?: string; syncStatus: string; title: string;
  photoPath?: string; latitude?: number; longitude?: number;
};
type LocalUser = { id: string; remoteUserId?: string; email: string };
type CreationRecovery = { title: string; remoteId: string };
type Baseline = { uidHash: string; checkedAt: string; rows: Row[]; creationRecovery?: CreationRecovery };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function preference(key: string): string {
  let xml: string;
  try {
    xml = execFileSync('adb', ['-s', serial, 'shell', 'run-as', appId, 'cat',
      'shared_prefs/CapacitorStorage.xml'], {
      encoding: 'utf8', timeout: 12_000, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    throw new Error('No se pudo verificar Capacitor Preferences mediante ADB.');
  }
  const value = xml.match(new RegExp(`<string name="${key}">([\\s\\S]*?)</string>`))?.[1] ?? '';
  return value.replace(/&(?:quot|apos|lt|gt|amp|#\d+|#x[\da-fA-F]+);/g, entity => {
    const named: Record<string, string> = { '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
    return named[entity] ?? String.fromCodePoint(entity.startsWith('&#x')
      ? Number.parseInt(entity.slice(3, -1), 16) : Number(entity.slice(2, -1)));
  });
}

function readArray<T>(key: string): T[] {
  try {
    const value: unknown = JSON.parse(preference(key) || '[]');
    if (Array.isArray(value)) return value;
  } catch { /* Preserve a fixed diagnostic rather than printing JSON. */ }
  throw new Error('No se pudo validar el inventario local.');
}

function selectedUser(): LocalUser | undefined {
  return readArray<LocalUser>('tareafacil_users').find(user => user.remoteUserId === credentials().uid);
}

function readBaseline(envName: string): Baseline {
  const path = process.env[envName];
  if (!path) throw new Error(`Falta el manifiesto privado ${envName}.`);
  try {
    const baseline = JSON.parse(readFileSync(path, 'utf8')) as Baseline;
    if (baseline.uidHash !== sha256(credentials().uid) || !Array.isArray(baseline.rows) ||
        !baseline.rows.every(row => uuid.test(row.id) && typeof row.deleted === 'boolean' &&
          Number.isSafeInteger(row.revision) && row.revision >= 0) ||
        new Set(baseline.rows.map(row => row.id)).size !== baseline.rows.length) throw new Error();
    return baseline;
  } catch {
    throw new Error('El manifiesto de aislamiento no coincide con el UID o su formato es inválido.');
  }
}

function matches(left: Row[], right: Row[]): boolean {
  const expected = new Map(right.map(row => [row.id, row]));
  if (left.length !== expected.size || new Set(left.map(row => row.id)).size !== left.length) return false;
  return left.every(row => {
    const match = expected.get(row.id);
    return match?.deleted === row.deleted && match.revision === row.revision;
  });
}

export function verifiedBaseline(): Baseline {
  if (simpleIsolation()) return { uidHash: sha256(credentials().uid), checkedAt: new Date().toISOString(), rows: [] };
  const remote = readBaseline('EVA3_REMOTE_BASELINE_PATH');
  const age = Date.now() - Date.parse(remote.checkedAt);
  if (!Number.isFinite(age) || age < -60_000 || age > 30 * 60_000) {
    throw new Error('Se requiere una consulta de Supabase de los últimos 30 minutos.');
  }
  if (process.env.EVA3_PRIOR_INVENTORY_PATH) {
    const prior = readBaseline('EVA3_PRIOR_INVENTORY_PATH');
    if (!matches(remote.rows, prior.rows)) {
      throw new Error('Supabase difiere del inventario de la corrida anterior.');
    }
    if (prior.creationRecovery) {
      const { title, remoteId } = prior.creationRecovery;
      if (!title.startsWith('EVA3-APPIUM-03-') || !uuid.test(title.slice('EVA3-APPIUM-03-'.length)) ||
          !remote.rows.some(row => row.id === remoteId && !row.deleted)) {
        throw new Error('La creación pendiente no coincide con el inventario autorizado.');
      }
      remote.creationRecovery = prior.creationRecovery;
    }
  } else if (remote.rows.length) {
    throw new Error('La primera corrida requiere cero filas remotas.');
  }
  return remote;
}

export function verifyBeforeLaunch(): void {
  try {
    const proof = JSON.parse(readFileSync(new URL('./.private/cuenta-appium.json', import.meta.url), 'utf8'));
    const account = credentials();
    if (proof.projectId !== 'tareafacil-u3' || proof.roleAuthenticated !== true ||
        proof.uidHash !== sha256(account.uid) || proof.emailHash !== sha256(account.email.toLowerCase())) throw new Error();
  } catch {
    throw new Error('No se pudo vincular el correo y el UID a la cuenta nueva aprovisionada.');
  }
  if (simpleIsolation()) {
    const user = selectedUser();
    const current = preference('tareafacil_current_user_id');
    const account = credentials();
    if (current && (current !== user?.id || user.email.toLowerCase() !== account.email.toLowerCase())) {
      throw new Error('La sesion existente no pertenece a la cuenta exclusiva Appium.');
    }
    if (process.env.EVA3_EXISTING_SESSION === '1' && !current) {
      throw new Error('Se necesita iniciar sesion con la cuenta exclusiva; no se enviaran credenciales ficticias.');
    }
    const tasks = readArray<LocalTask>('tareafacil_tasks');
    if (user && tasks.some(task => task.userId === user.id && task.syncStatus !== 'synced')) {
      throw new Error('Hay cambios pendientes de Appium; conservar evidencia y reconciliar antes de probar.');
    }
    return;
  }
  const { rows } = verifiedBaseline();
  const user = selectedUser();
  const current = preference('tareafacil_current_user_id');
  if (current && (caseScope() !== 'remaining' || !process.env.EVA3_RESUME_RUN || current !== user?.id ||
      user.email.toLowerCase() !== credentials().email.toLowerCase())) {
    throw new Error('Solo se permite reutilizar la sesión comprobada de Appium al reanudar.');
  }
  const tasks = readArray<LocalTask>('tareafacil_tasks');
  if (tasks.some(task => task.syncStatus !== 'synced')) {
    throw new Error('Hay cambios locales sin sincronizar. Se bloqueó la apertura del APK.');
  }
  if (user && (user.email.toLowerCase() !== credentials().email.toLowerCase() ||
      tasks.some(task => task.userId === user.id && !rows.some(row => row.id === task.remoteId)))) {
    throw new Error('El perfil local de pruebas o su inventario no coincide.');
  }
}

export function hasAuthorizedSession(): boolean {
  if (!preference('tareafacil_current_user_id')) return false;
  activeTasks();
  return true;
}

export function lastSync(): string {
  const user = selectedUser();
  return user ? preference(`tareafacil_sync_${user.id}_${credentials().uid}`) : '';
}

export function activeTasks(): LocalTask[] {
  const user = selectedUser();
  if (!user || user.id !== preference('tareafacil_current_user_id') ||
      user.email.toLowerCase() !== credentials().email.toLowerCase()) {
    throw new Error('La sesión abierta no pertenece al UID autorizado.');
  }
  return readArray<LocalTask>('tareafacil_tasks').filter(task => task.userId === user.id);
}

function toRow(task: LocalTask): Row {
  if (!uuid.test(task.remoteId) || !Number.isSafeInteger(task.remoteRevision) || task.syncStatus !== 'synced') {
    throw new Error('Hay una fila cuya confirmación de sincronización está pendiente.');
  }
  return { id: task.remoteId, deleted: Boolean(task.deletedAt), revision: task.remoteRevision };
}

export function verifySyncedInventory(baseline: Baseline): void {
  if (simpleIsolation()) {
    baseline.rows = activeTasks().map(toRow);
    return;
  }
  if (!matches(activeTasks().map(toRow), baseline.rows)) {
    throw new Error('Las filas sincronizadas no coinciden con la línea base aprobada.');
  }
}

export function writeFinalInventory(directory: string, runId: string, baseline: Baseline, runIds: ReadonlySet<string>,
  checkpoint = false): void {
  const tasks = activeTasks();
  const rows = tasks.map(toRow);
  const inherited = rows.filter(row => baseline.rows.some(item => item.id === row.id));
  if (!matches(inherited, baseline.rows) ||
      [...runIds].some(id => !rows.some(row => row.id === id)) ||
      tasks.some(task => !baseline.rows.some(item => item.id === task.remoteId) && !runIds.has(task.remoteId))) {
    throw new Error('El inventario final incluye cambios fuera de las tareas de esta corrida.');
  }
  const privateDirectory = fileURLToPath(new URL('./.private/', import.meta.url));
  mkdirSync(privateDirectory, { recursive: true });
  const prefix = checkpoint ? 'reanudacion' : 'inventario';
  writeFileSync(resolve(privateDirectory, `${prefix}-${runId}.json`), JSON.stringify({
    uidHash: baseline.uidHash, checkedAt: new Date().toISOString(), rows,
    ...(checkpoint && baseline.creationRecovery ? { creationRecovery: baseline.creationRecovery } : {}),
  }, null, 2), { flag: 'wx' });
  writeFileSync(resolve(directory, checkpoint ? 'reanudacion-resumen.json' : 'inventario-resumen.json'), JSON.stringify({
    initialRows: baseline.rows.length, finalRows: rows.length, created: runIds.size,
  }, null, 2), { flag: 'wx' });
}

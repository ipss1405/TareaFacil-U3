import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const arg = name => args[args.indexOf(name) + 1];
if (!args.includes('--run') || arg('--project') !== 'tareafacil-u3' || !args.includes('--user-a') || !args.includes('--user-b')) {
  console.log('Uso: node scripts/security/test-tasks-u3-rls.mjs --run --project tareafacil-u3 --user-a UID_DEMO_A --user-b UID_DEMO_B');
  process.exit(1);
}
const uidA = arg('--user-a'), uidB = arg('--user-b');
if (!uidA || !uidB || uidA === uidB) throw new Error('Se requieren dos usuarios diferentes.');
const report = { scope: 'Firebase tareafacil-u3 / public.tasks_u3 únicamente', checks: [], temporaryIds: [], cleanup: [] };
let stage = 'configuration';
let app; let deleteApp; let tokenA; let tokenB; let base; let publicKey; let requests = 0;
const checks = report.checks;
const check = (scenario, pass, details) => checks.push({ scenario, result: pass ? 'PASS' : 'FAIL', details });
const must = (condition, label) => { if (!condition) throw new Error(label); };
const field = (text, name) => text.match(new RegExp('\\b' + name + '\\s*:\\s*([\'\"])(.*?)\\1'))?.[2];
const request = async (url, options) => {
  must(++requests <= 45, 'REQUEST_LIMIT');
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
  const data = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, data };
};
const rest = (method, token, params, body) => {
  const headers = { apikey: publicKey, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (token !== null) headers.Authorization = 'Bearer ' + token;
  return request(base + '/rest/v1/tasks_u3?' + new URLSearchParams(params), {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
};
const query = id => ({ id: 'eq.' + id, select: 'id,owner_id,title,completed,revision,deleted_at' });
const row = (owner, title) => {
  const id = randomUUID(); report.temporaryIds.push(id);
  return { id, owner_id: owner, local_task_id: Date.now() + report.temporaryIds.length,
    origin_device_id: randomUUID(), title: 'EVA3-SECURITY-TEMP-' + title, description: 'Prueba controlada temporal; no contiene datos personales.',
    completed: false, created_at: new Date().toISOString(), scheduled_at: null, latitude: null, longitude: null,
    accuracy: null, external_source: null, external_id: null, deleted_at: null };
};
try {
  must(!!process.env.GOOGLE_APPLICATION_CREDENTIALS, 'CREDENTIAL_ENV_MISSING');
  const firebaseText = await readFile(resolve(root, 'src/environments/firebase.config.ts'), 'utf8');
  const supabaseText = await readFile(resolve(root, 'src/environments/supabase.config.ts'), 'utf8');
  const apiKey = field(firebaseText, 'apiKey'); const project = field(firebaseText, 'projectId');
  base = field(supabaseText, 'url'); publicKey = field(supabaseText, 'publishableKey');
  must(project === 'tareafacil-u3' && apiKey && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base ?? '') && publicKey?.startsWith('sb_publishable_'), 'CONFIG_SCOPE_MISMATCH');
  const adminRequire = createRequire(resolve(root, 'scripts/firebase/package.json'));
  const adminApp = adminRequire('firebase-admin/app'); deleteApp = adminApp.deleteApp;
  // Local administrative process only. Sign with the external service-account key
  // in memory; avoid requiring the additional IAM signBlob permission of ADC signing.
  const credential = JSON.parse(await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  must(credential.type === 'service_account' && credential.project_id === project, 'EXTERNAL_CREDENTIAL_PROJECT_MISMATCH');
  app = adminApp.initializeApp({ credential: adminApp.cert(credential), projectId: project }, 'eva3-security-' + randomUUID());
  const auth = adminRequire('firebase-admin/auth').getAuth(app);
  stage = 'read-existing-demo-users';
  const users = await Promise.all([auth.getUser(uidA), auth.getUser(uidB)]);
  must(users.every(user => !user.disabled && user.email?.endsWith('@example.test')), 'ONLY_EXISTING_ENABLED_DEMO_USERS_ALLOWED');
  const signIn = async user => {
    stage = 'create-in-memory-demo-token';
    const custom = await auth.createCustomToken(user.uid);
    stage = 'exchange-demo-token';
    const result = await request('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=' + encodeURIComponent(apiKey), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: custom, returnSecureToken: true })
    });
    must(result.ok && result.data?.idToken, 'DEMO_SIGNIN_FAILED');
    const token = result.data.idToken;
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    must(claims.sub === user.uid && claims.aud === project && claims.iss === 'https://securetoken.google.com/' + project && claims.exp > Date.now()/1000, 'INVALID_DEMO_CLAIMS');
    report.checks.push({ scenario: 'Presencia de claims Firebase demo', result: 'PASS', details: Object.fromEntries(['sub','iss','aud','exp','role'].map(key => [key, Object.hasOwn(claims, key)])) });
    return token;
  };
  [tokenA, tokenB] = await Promise.all(users.map(signIn));
  check('JWT Firebase de ambas cuentas demo', true, 'sub/iss/aud/exp validados en memoria; role no se modifica; sin imprimir tokens ni identificadores de usuario.');
  stage = 'tasks-u3-tests';
  const a = row(uidA, 'A'), b = row(uidB, 'B');
  for (const [fixture, token] of [[a, tokenA], [b, tokenB]]) {
    const created = await rest('POST', token, { select: 'id' }, fixture);
    must(created.ok && created.data?.[0]?.id === fixture.id, 'OWN_FIXTURE_CREATION_FAILED_HTTP_' + created.status);
  }
  check('Crear fixtures propios A/B', true, 'Dos filas temporales UUID nuevas; sin tocar tareas existentes.');
  const before = await rest('GET', tokenB, query(b.id));
  must(before.ok && before.data?.length === 1, 'OWNER_POSITIVE_CONTROL_FAILED');
  const read = await rest('GET', tokenA, query(b.id));
  check('A no puede leer tarea B', read.ok && Array.isArray(read.data) && read.data.length === 0, 'HTTP ' + read.status + '; se exige lista vacía.');
  const update = await rest('PATCH', tokenA, query(b.id), { title: 'EVA3-SECURITY-UNAUTHORIZED' });
  let after = await rest('GET', tokenB, query(b.id));
  check('A no puede actualizar tarea B', (update.status === 403 || update.ok && update.data?.length === 0) && JSON.stringify(after.data) === JSON.stringify(before.data), 'HTTP ' + update.status + '; verificación posterior como B.');
  const remove = await rest('DELETE', tokenA, query(b.id));
  after = await rest('GET', tokenB, query(b.id));
  check('A no puede eliminar tarea B', (remove.status === 403 || remove.ok && remove.data?.length === 0) && JSON.stringify(after.data) === JSON.stringify(before.data), 'HTTP ' + remove.status + '; la fila B permanece intacta.');
  const forged = row(uidB, 'FORGED');
  const insert = await rest('POST', tokenA, { select: 'id' }, forged);
  const forgedRead = await rest('GET', tokenB, query(forged.id));
  check('INSERT con owner_id ajeno rechazado', [401,403].includes(insert.status) && insert.data?.code === '42501' && forgedRead.ok && forgedRead.data?.length === 0, 'HTTP ' + insert.status + '; SQLSTATE ' + (insert.data?.code ?? 'sin código') + '.');
  const ids = { id: 'in.(' + a.id + ',' + b.id + ')', select: 'id' };
  const anonymous = await rest('GET', null, ids);
  check('Sin JWT no se exponen tareas A/B', [401,403].includes(anonymous.status) || anonymous.ok && anonymous.data?.length === 0, 'HTTP ' + anonymous.status + (anonymous.ok ? '; lista vacía: RLS filtra, no necesariamente devuelve error HTTP.' : '; acceso rechazado.'));
  const invalid = await rest('GET', 'invalid-security-test-token', ids);
  check('Token inválido rechazado', [400,401,403].includes(invalid.status), 'HTTP ' + invalid.status + '.');
  const parts = tokenA.split('.'); parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
  const tampered = await rest('GET', parts.join('.'), ids);
  check('JWT con firma manipulada rechazado', [400,401,403].includes(tampered.status), 'HTTP ' + tampered.status + '.');
  const owner = await rest('PATCH', tokenA, query(a.id), { owner_id: uidB });
  const ownRead = await rest('GET', tokenA, query(a.id));
  check('Cambiar owner_id propio a otro usuario rechazado', [401,403].includes(owner.status) && owner.data?.code === '42501' && ownRead.ok && ownRead.data?.[0]?.owner_id === uidA, 'HTTP ' + owner.status + '; SQLSTATE ' + (owner.data?.code ?? 'sin código') + '; propietario original conservado.');
  const invalidRow = row(uidA, 'INVALID-TYPE');
  const invalidData = await rest('POST', tokenA, { select: 'id' }, { ...invalidRow, completed: 'NOT_A_BOOLEAN' });
  check('API rechaza tipo manipulado en completed', invalidData.status === 400, 'HTTP ' + invalidData.status + '; sin payload ni errores detallados.');
} catch (error) {
  const safe = /^[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'ERROR_DE_PRUEBA_O_RED_SIN_DETALLES_SENSIBLES';
  const code = error?.code ?? error?.cause?.code;
  check('Ejecución completa', false, { stage, reason: safe, code: typeof code === 'string' && /^[A-Za-z0-9_/-]{1,80}$/.test(code) ? code : 'not-reported' });
} finally {
  if (base && tokenA && tokenB) {
    for (const id of report.temporaryIds) {
      let removed = false; let deletionConfirmed = false;
      for (const token of [tokenA, tokenB]) {
        try { await rest('PATCH', token, query(id), { deleted_at: new Date().toISOString() }); const deletion = await rest('DELETE', token, query(id)); if (deletion.ok && deletion.data?.some(row => row.id === id)) deletionConfirmed = true; } catch { /* Verify below; never assume cleanup succeeded. */ }
      }
      try {
        const views = await Promise.all([rest('GET', tokenA, query(id)), rest('GET', tokenB, query(id))]);
        removed = views.every(view => view.ok && Array.isArray(view.data) && view.data.length === 0);
      } catch { /* Leave the UUID documented for manual review. */ }
      report.cleanup.push({ id, result: removed ? (deletionConfirmed ? 'PASS: DELETE confirmó eliminación física; no visible para A/B' : 'PASS: UUID no existente/no visible para A/B; no se confirmó una inserción de esta fila') : 'PENDIENTE: comprobar/eliminar esta fila temporal en tasks_u3' });
      if (!removed) checks.push({ scenario: 'Limpieza temporal ' + id, result: 'FAIL', details: 'La eliminación no pudo confirmarse.' });
    }
  }
  if (app) await deleteApp(app).catch(() => undefined);
  tokenA = undefined; tokenB = undefined;
}
report.requestCount = requests;
console.log(JSON.stringify(report, null, 2));
if (checks.some(item => item.result === 'FAIL')) process.exitCode = 1;

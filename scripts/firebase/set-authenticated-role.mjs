import { realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = `Administración LOCAL de Firebase Authentication (no es código cliente).

Listar, sin cambios:
  node scripts/firebase/set-authenticated-role.mjs --list --project ID_PROYECTO
Asignar a todos los usuarios existentes:
  node scripts/firebase/set-authenticated-role.mjs --apply --all --project ID_PROYECTO
Asignar solo a usuarios de demostración (se puede repetir --uid):
  node scripts/firebase/set-authenticated-role.mjs --apply --uid UID_USUARIO --project ID_PROYECTO

Requiere GOOGLE_APPLICATION_CREDENTIALS con una ruta a credenciales FUERA del repositorio.
No imprime tokens, contraseñas ni credenciales. Sin argumentos muestra esta ayuda.`;

export function parseArguments(args) {
  if (!args.length || (args.length === 1 && args[0] === '--help')) return { help: true };
  let mode; let projectId; let all = false; const uids = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--list' || arg === '--apply') {
      if (mode) throw new Error('Selecciona solamente --list o --apply.');
      mode = arg;
    } else if (arg === '--all') {
      if (all) throw new Error('No repitas --all.');
      all = true;
    } else if (arg === '--project' || arg === '--uid') {
      const value = args[++i];
      if (!value || value.startsWith('--') || !value.trim()) throw new Error('Falta un valor de argumento.');
      if (arg === '--project') {
        if (projectId) throw new Error('No repitas --project.');
        projectId = value;
      } else {
        if (value.length > 128) throw new Error('UID inválido.');
        uids.push(value);
      }
    } else throw new Error('Argumento no reconocido. Usa --help.');
  }
  if (!mode || !projectId || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new Error('Indica --list o --apply y un --project válido.');
  }
  if (all && uids.length) throw new Error('Selecciona --all o --uid, no ambos.');
  if (mode === '--apply' && !all && !uids.length) throw new Error('Para escribir debes indicar --all o --uid.');
  if (mode === '--list' && all) throw new Error('--all se utiliza solamente con --apply.');
  return { apply: mode === '--apply', projectId, uids: [...new Set(uids)] };
}

function claimStatus(user) {
  const claims = user.customClaims ?? {};
  return claims.role === 'authenticated' ? 'authenticated' : Object.hasOwn(claims, 'role') ? 'otro valor' : 'ausente';
}

// Injected Auth API also allows testing this workflow without credentials or network.
export async function processUsers(auth, { apply = false, uids = [] }) {
  const users = [];
  let pageToken;
  do {
    const page = await auth.listUsers(1000, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken);

  const selected = uids.length ? users.filter(user => uids.includes(user.uid)) : users;
  if (uids.some(uid => !selected.some(user => user.uid === uid))) {
    throw new Error('Algún UID solicitado no existe en el proyecto. No se aplicaron cambios.');
  }
  const rows = []; let failures = 0;
  for (const listed of selected) {
    let user = listed;
    let claim = claimStatus(user);
    if (apply) {
      try {
        // Read again immediately before merging; do not overwrite claims from a stale listing.
        user = await auth.getUser(listed.uid);
        if (user.customClaims?.role === 'authenticated') claim = 'authenticated (sin cambios)';
        else {
          await auth.setCustomUserClaims(user.uid, { ...(user.customClaims ?? {}), role: 'authenticated' });
          const confirmed = await auth.getUser(user.uid);
          if (confirmed.customClaims?.role !== 'authenticated') throw new Error('Claim no confirmado.');
          claim = 'authenticated (confirmado)';
        }
      } catch {
        // Never print SDK error objects: they can contain request details or credentials.
        claim = 'ERROR: asignación no confirmada'; failures++;
      }
    }
    rows.push({ correo: user.email ?? '(sin correo)', uid: user.uid, claim });
  }
  return { rows, failures };
}

async function main() {
  let options;
  try { options = parseArguments(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; return; }
  if (options.help) { console.log(HELP); return; }
  let app;
  try {
    const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (!credentialPath?.trim()) {
      console.error('Configura GOOGLE_APPLICATION_CREDENTIALS. No se realizaron operaciones.');
      process.exitCode = 1; return;
    }
    const actual = await realpath(resolve(credentialPath));
    const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
    const fromRoot = relative(root, actual);
    const outside = fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot);
    if (!outside || !(await stat(actual)).isFile()) {
      console.error('Las credenciales deben ser un archivo externo al repositorio. No se realizaron operaciones.');
      process.exitCode = 1; return;
    }
    const { initializeApp, applicationDefault, deleteApp } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    app = initializeApp({ credential: applicationDefault(), projectId: options.projectId });
    try {
      const result = await processUsers(getAuth(app), options);
      console.table(result.rows);
      if (result.failures) process.exitCode = 1;
    } finally { await deleteApp(app); }
  } catch {
    console.error('No se completó la operación. Revisa credenciales externas, permisos y proyecto. No se muestran detalles sensibles.');
    process.exitCode = 1;
  }
}

// Importing for local unit tests never initializes Firebase or reads credentials.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();

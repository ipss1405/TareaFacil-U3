import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applicationDefault, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const projectId = 'tareafacil-u3';
let app;
let created;
try {
  const email = process.env.EVA3_TEST_EMAIL?.trim();
  const password = process.env.EVA3_TEST_PASSWORD;
  if (process.argv[2] !== '--create-new-appium-account' || !email || !password ||
      !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Missing provisioning inputs');
  }
  const credentialPath = realpathSync(process.env.GOOGLE_APPLICATION_CREDENTIALS);
  const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
  const inside = relative(root, credentialPath);
  if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep)) {
    throw new Error('Credential must be outside the repository');
  }
  if (JSON.parse(readFileSync(credentialPath, 'utf8')).project_id !== projectId) {
    throw new Error('Unexpected Firebase project');
  }
  const privateDirectory = new URL('../../e2e-appium/.private/', import.meta.url);
  const accountProof = new URL('cuenta-appium.json', privateDirectory);
  if (existsSync(accountProof)) throw new Error('An account was already provisioned for this checkout');
  mkdirSync(privateDirectory, { recursive: true });
  app = initializeApp({ credential: applicationDefault(), projectId });
  const auth = getAuth(app);
  // createUser rejects a duplicate email. A duplicate lookup is never used as a write target.
  created = await auth.createUser({ email, password, displayName: 'EVA3 Appium' });
  await auth.setCustomUserClaims(created.uid, { role: 'authenticated' });
  const user = await auth.getUser(created.uid);
  if (user.customClaims?.role !== 'authenticated' || user.disabled) {
    throw new Error('New account not verified');
  }
  const hash = value => createHash('sha256').update(value).digest('hex');
  writeFileSync(accountProof, JSON.stringify({
    projectId, uidHash: hash(user.uid), emailHash: hash(user.email.toLowerCase()), roleAuthenticated: true,
  }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ created: true, roleAuthenticated: true }));
} catch (error) {
  const code = error?.code === 'auth/email-already-exists' ? 'correo-ya-registrado' : 'aprovisionamiento-no-confirmado';
  console.error(JSON.stringify({ created: Boolean(created), roleAuthenticated: null, code }));
  process.exitCode = 1;
} finally {
  if (app) await deleteApp(app);
}

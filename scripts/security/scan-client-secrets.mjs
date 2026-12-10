import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const files = new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean));
async function walk(directory) {
  for (const entry of await readdir(resolve(root, directory), { withFileTypes: true }).catch(() => [])) {
    if (['node_modules', '.git', '.angular'].includes(entry.name)) continue;
    const file = (directory + '/' + entry.name).replace(/^\.\//, '');
    if (entry.isDirectory()) await walk(file);
    else if (entry.isFile()) files.add(file);
  }
}
await walk('.');
const findings = [];
const patterns = [
  ['private-key-material', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['service-account-json', /"type"\s*:\s*"service_account"/],
  ['private-key-json-value', /"private_key"\s*:\s*"[^"\s]{20,}/],
  ['private-supabase-key', /sb_secret_[A-Za-z0-9_-]{20,}/],
  ['github-token', /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/]
];
let scanned = 0;
for (const file of files) {
  const data = await readFile(resolve(root, file)).catch(() => null);
  if (!data || data.includes(0)) continue;
  const text = data.toString('utf8'); scanned++;
  for (const [kind, pattern] of patterns) if (pattern.test(text)) findings.push({ file, kind });
  for (const candidate of text.matchAll(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
    try {
      const payload = JSON.parse(Buffer.from(candidate[0].split('.')[1], 'base64url').toString());
      if (payload.role === 'service_role') findings.push({ file, kind: 'service-role-jwt' });
    } catch { /* No token values are printed. */ }
  }
  const appFile = file.startsWith('src/') || file.startsWith('www/') || file.startsWith('android/app/src/main/assets/');
  if (appFile && /firebase-admin(?:\/|['"])/.test(text)) findings.push({ file, kind: 'admin-sdk-in-client' });
  if (/^(?:.*\/)?\.env(?:\..*)?$/.test(file) && file !== '.env.example' && !file.endsWith('/.env.example')) findings.push({ file, kind: 'environment-file-review' });
  if (extname(file).toLowerCase() === '.json' && /firebase-adminsdk|service-account|service_account|serviceAccountKey/i.test(file)) findings.push({ file, kind: 'administrative-credential-filename' });
}
console.log(JSON.stringify({ scannedTextFiles: scanned, result: findings.length ? 'REVIEW_REQUIRED' : 'PASS', findings,
  scope: ['repository tracked/untracked files, excluding ignored dependencies', 'src/assets', 'www', 'Android packaged assets'],
  limitation: 'Pattern scan; not proof against every possible secret. Git history and external credentials are excluded.' }, null, 2));
if (findings.length) process.exitCode = 1;

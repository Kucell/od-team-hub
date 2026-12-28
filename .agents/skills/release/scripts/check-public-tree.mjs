#!/usr/bin/env node
// Guard for the public repository tree: no secrets, private IPs, or local state.
// Usage: node .agents/skills/release/scripts/check-public-tree.mjs
import {execFileSync} from 'node:child_process';
import {readFileSync, statSync, readdirSync} from 'node:fs';
import {join, relative, extname} from 'node:path';

const root = process.cwd();
const skipDirs = new Set(['.git', 'node_modules', '.test-tmp', 'state', 'stage']);

function trackedFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'utf8'});
    return out.split('\0').filter(Boolean);
  } catch {
    const files = [];
    const walk = dir => {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) walk(join(dir, entry.name));
        } else if (entry.isFile()) {
          files.push(relative(root, join(dir, entry.name)));
        }
      }
    };
    walk(root);
    return files;
  }
}

const rules = [
  {name: 'private key header', re: /-{5}BEGIN [A-Z ]*PRIVATE KEY-{5}/},
  {name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/},
  {name: 'API key token', re: /\bsk-[A-Za-z0-9]{20,}\b/},
  {name: 'private IPv4 literal', re: /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d.])/},
];

const ipAllowlist = new Set(['tests/unit/model/model-relay.test.mjs', 'tests/unit/preview/preview-http.test.mjs']);
const keyAllowlist = new Set(['tests/unit/gateway/client-config.test.mjs']);
const bannedExtensions = new Set(['.sqlite', '.sqlite3', '.db', '.pem', '.key', '.crt', '.p12', '.pfx', '.log', '.zip', '.tgz']);
const extra = (process.env.PUBLIC_TREE_DENYLIST || '')
  .split(',').map(s => s.trim()).filter(Boolean).map(term => ({name: 'denylist: ' + term, re: new RegExp(term, 'i')}));

const violations = [];
for (const file of trackedFiles()) {
  const full = join(root, file);
  let info;
  try { info = statSync(full); } catch { continue; }
  if (!info.isFile()) continue;
  const ext = extname(file).toLowerCase();
  if (bannedExtensions.has(ext) || /\.env(?:\..+)?$/.test(file) && !/\.env\.example$/.test(file)) {
    violations.push(file + ': tracked local state or credential file');
    continue;
  }
  if (info.size > 2 * 1024 * 1024) continue;
  const bytes = readFileSync(full);
  if (bytes.includes(0)) continue;
  const text = bytes.toString('utf8');
  for (const rule of rules) {
    if (rule.name === 'private IPv4 literal' && ipAllowlist.has(file)) continue;
    if (rule.name === 'private key header' && keyAllowlist.has(file)) continue;
    const match = rule.re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split('\n').length;
      violations.push(file + ':' + line + ': ' + rule.name);
    }
  }
  for (const rule of extra) {
    const match = rule.re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split('\n').length;
      violations.push(file + ':' + line + ': ' + rule.name);
    }
  }
}

if (violations.length) {
  console.error('Public tree check failed:');
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('Public tree check passed (' + trackedFiles().length + ' files).');

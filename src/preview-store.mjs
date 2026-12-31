import {pageBytes as maxFileBytes} from './page-limits.mjs';
import {posix} from 'node:path';
import {check,hash} from './store.mjs';

const entry = 'index.html';
const maxFiles = 1000;

const maxPackageBytes = 128 * 1024 * 1024;
const html = new Set(['.html', '.htm']);
const extensions = new Set([...html, '.css', '.js', '.mjs', '.json', '.md', '.png', '.jpg', '.jpeg', '.gif',
  '.svg', '.webp', '.avif', '.ico', '.bmp', '.woff', '.woff2', '.ttf', '.otf', '.wasm']);
const unsafePathChar = /[<>:"\\|?*%#\p{Cc}\p{Cf}\p{Cs}]/u;
const reservedName = /^(?:con|conin\$|conout\$|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i;
const sensitiveName = /^(?:credentials?|secrets?|service[-_]account|private[-_]key)(?:\.|$)/i;
const digestFormat = /^[0-9a-f]{64}$/;
const base64Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function object(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function fields(value, names, message) {
  check(object(value) && Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key)),
    400, message);
}

function projectId(value) {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value) && value === value.trim(),
    400, '无效的预览项目标识');
}

function requireDigest(value) {
  check(typeof value === 'string' && value.length === 64 && digestFormat.test(value), 400, '无效的预览摘要');
}

function writeArgs(project, uid, expected) {
  projectId(project);
  check(Number.isSafeInteger(uid) && uid > 0, 400, '无效的预览操作人');
  if (expected !== null) requireDigest(expected);
}

function filePath(path) {
  check(typeof path === 'string' && Buffer.byteLength(path) <= 512 && path.normalize() === path &&
    !unsafePathChar.test(path), 400, '无效的预览文件路径');
  const parts = path.split('/');
  const prefix = parts[0];
  check(parts.length >= 2 && (prefix === 'interactive' || prefix === 'static'),
    400, '预览文件须位于 interactive/ 或 static/');
  for (const part of parts) {
    check(part && Buffer.byteLength(part) <= 255 && !part.startsWith('.') && part.trim() === part &&
      !part.endsWith('.') && !reservedName.test(part) && !sensitiveName.test(part), 400, '无效的预览文件路径段');
  }
  const extension = posix.extname(path).toLowerCase();
  check(extensions.has(extension), 400, '不支持的预览文件类型');
  return parts;
}

function registerPath(index, parts) {
  let path = '';
  for (let i = 0; i < parts.length; i++) {
    path += '/' + parts[i];
    const file = i === parts.length - 1;
    const key = path.toUpperCase().normalize();
    const previous = index.get(key);
    check(!previous || (!file && !previous.file && previous.path === path), 400, '预览文件路径冲突');
    if (!previous) index.set(key, {path, file});
  }
}

function normalizeManifest(manifest) {
  fields(manifest, ['version', 'entry', 'routes', 'files'], '无效的预览清单');
  const {version, files, routes} = manifest;
  check(typeof version === 'string' && version.length > 0 && version.length <= 128 && version.trim() === version &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(version) && manifest.entry === entry, 400, '无效的预览版本或首页');
  check(Array.isArray(files), 400, '无效的预览文件列表');
  check(files.length <= maxFiles, 413, '预览文件数量超出限制');
  const fileIndex = new Map();
  const pathIndex = new Map();
  const sizes = new Map();
  let total = 0;
  for (const file of files) {
    fields(file, ['path', 'bytes', 'sha256'], '无效的预览文件记录');
    const {path, bytes, sha256} = file;
    registerPath(pathIndex, filePath(path));
    requireDigest(sha256);
    check(Number.isSafeInteger(bytes) && bytes >= 0, 400, '无效的预览文件大小');
    total += bytes;
    check(bytes <= maxFileBytes && total <= maxPackageBytes, 413, '预览文件大小超出限制');
    check(!sizes.has(sha256) || sizes.get(sha256) === bytes, 400, '相同摘要的预览文件大小不一致');
    sizes.set(sha256, bytes);
    fileIndex.set(path, {path, bytes, sha256});
  }
  check(fileIndex.has('interactive/' + entry) && fileIndex.has('static/' + entry), 400, '预览包缺少交互或静态首页');

  check(object(routes) && Object.hasOwn(routes, entry) && routes[entry] === '', 400, '预览路由缺少首页映射');
  const names = Object.keys(routes).sort();
  check(names.length <= files.length, 400, '预览路由数量超过文件数量');
  for (const name of names) {
    check(name.length <= 220 && !name.includes('/') && !/^DEV-/i.test(name) &&
      html.has(posix.extname(name).toLowerCase()) && fileIndex.has('static/' + name),
      400, '预览路由须指向同版静态设计页');
    if (name === entry) continue;
    const route = routes[name];
    check(typeof route === 'string' && route.length <= 2048 && !/[\\"<>\s\p{Cc}\p{Cf}\p{Cs}]/u.test(route),
      400, '无效的预览路由');
    // 路由值属于首页的 hash，校验资源时只取其文档路径。
    const target = route.split(/[?#]/, 1)[0];
    check(html.has(posix.extname(target).toLowerCase()) && fileIndex.has('interactive/' + target),
      400, '预览路由缺少同版交互页面');
  }
  const sortedFiles = [...fileIndex.keys()].sort();
  const normalized = {version, entry, routes: Object.fromEntries(names.map(name => [name, routes[name]])),
    files: sortedFiles.map(path => fileIndex.get(path))};
  return {normalized, sizes};
}

function decode(encoded, bytes, sha256) {
  const padding = (3 - bytes % 3) % 3;
  check(typeof encoded === 'string' && encoded.length === Math.ceil(bytes / 3) * 4, 400, '预览内容编码长度不符');
  const length = encoded.length - padding;
  check(!/[^A-Za-z0-9+/]/.test(encoded.slice(0, length)) && encoded.endsWith('='.repeat(padding)) &&
    (!padding || !(base64Alphabet.indexOf(encoded[length - 1]) & (padding === 2 ? 15 : 3))),
    400, '无效的预览内容 Base64 编码');
  const data = Buffer.from(encoded, 'base64');
  check(data.length === bytes && hash(data) === sha256, 400, '预览内容与清单摘要不一致');
  return data;
}

export function previewStore(store) {
  const {db, run, one, all, tx, audit} = store;
  db.exec(`
    CREATE TABLE IF NOT EXISTS preview_versions(
      id INTEGER PRIMARY KEY, project TEXT NOT NULL, digest TEXT NOT NULL, version TEXT NOT NULL,
      entry TEXT NOT NULL, routes TEXT NOT NULL, created INTEGER NOT NULL, uid INTEGER NOT NULL,
      UNIQUE(project,digest));
    CREATE INDEX IF NOT EXISTS preview_versions_project_order ON preview_versions(project,id DESC);
    CREATE TABLE IF NOT EXISTS preview_blobs(
      project TEXT NOT NULL, sha256 TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(project,sha256));
    CREATE TABLE IF NOT EXISTS preview_files(
      project TEXT NOT NULL, digest TEXT NOT NULL, path TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL,
      PRIMARY KEY(project,digest,path), FOREIGN KEY(project,digest) REFERENCES preview_versions(project,digest),
      FOREIGN KEY(project,sha256) REFERENCES preview_blobs(project,sha256));
    CREATE TABLE IF NOT EXISTS preview_active(
      project TEXT PRIMARY KEY NOT NULL, digest TEXT NOT NULL,
      FOREIGN KEY(project,digest) REFERENCES preview_versions(project,digest));
  `);

  const active = project => one('SELECT digest FROM preview_active WHERE project=?', project)?.digest ?? null;
  const version = (project, digest) => one('SELECT id,version,entry,routes FROM preview_versions WHERE project=? AND digest=?',
    project, digest);

  function list(project) {
    projectId(project);
    // 一条查询让指针与列表来自同一个 SQLite 快照，包括尚未激活的候选。
    const rows = all(`SELECT a.digest AS active, v.version, v.digest, v.created, v.entry, v.routes
      FROM (SELECT ? AS project) p LEFT JOIN preview_active a USING(project)
      LEFT JOIN preview_versions v USING(project) ORDER BY v.id DESC`, project);
    return {active: rows[0].active, versions: rows.filter(row => row.digest !== null).map(
      ({version, digest, created, entry, routes}) => ({version, digest, created, entry, routes: JSON.parse(routes)}))};
  }

  function publish(project, uid, expected, manifest, blobs, record = receipt => receipt) {
    writeArgs(project, uid, expected);
    const {normalized, sizes} = normalizeManifest(manifest);
    const digest = hash(JSON.stringify(normalized));
    check(object(blobs), 400, '无效的预览内容集合');
    const supplied = Object.keys(blobs);
    check(supplied.length <= sizes.size && supplied.every(sha256 => sizes.has(sha256)), 400, '上传含清单外的预览内容');

    return tx(() => {
      check(active(project) === expected, 409, '当前预览基线已变化，请重新读取');
      const unchanged = !!version(project, digest);
      check(unchanged || !one('SELECT 1 FROM preview_versions WHERE project=? AND version=?', project, normalized.version),
        409, '版本名已被其他内容占用，请重新生成候选版本');
      // 每次只解码一个 blob。任何内容校验或审计失败时，SQLite 回滚此前写入。
      const storedSize = db.prepare('SELECT length(content) AS bytes FROM preview_blobs WHERE project=? AND sha256=?');
      const insertBlob = db.prepare('INSERT INTO preview_blobs(project,sha256,content) VALUES(?,?,?)');
      for (const [sha256, bytes] of sizes) {
        const stored = storedSize.get(project, sha256);
        check(!stored || stored.bytes === bytes, 400, '预览内容与已有摘要的大小不一致');
        const data = Object.hasOwn(blobs, sha256) ? decode(blobs[sha256], bytes, sha256) : null;
        if (!stored) {
          check(data, 400, '缺少同项目的预览内容');
          insertBlob.run(project, sha256, data);
        }
      }
      if (unchanged) return record({digest, unchanged});

      run(`INSERT INTO preview_versions(project,digest,version,entry,routes,created,uid) VALUES(?,?,?,?,?,?,?)`,
        project, digest, normalized.version, entry, JSON.stringify(normalized.routes), Date.now(), uid);
      const insertFile = db.prepare('INSERT INTO preview_files(project,digest,path,bytes,sha256) VALUES(?,?,?,?,?)');
      for (const {path, bytes, sha256} of normalized.files) insertFile.run(project, digest, path, bytes, sha256);
      audit(uid, '发布预览候选', `${project}/${digest}`);
      return record({digest, unchanged});
    });
  }

  function activate(project, uid, expected, digest) {
    writeArgs(project, uid, expected);
    requireDigest(digest);
    return tx(() => {
      check(active(project) === expected, 409, '当前预览基线已变化，请重新读取');
      const target = version(project, digest);
      check(target, 404, '预览版本不存在');
      check(!target.version.startsWith('单页评审 · '), 409, '单页评审不能覆盖项目确认版，请提交完整项目版本');
      if (expected === digest) return {active: digest};
      const previous = expected && version(project, expected);
      run(`INSERT INTO preview_active(project,digest) VALUES(?,?) ON CONFLICT(project) DO UPDATE SET digest=excluded.digest`,
        project, digest);
      audit(uid, previous && previous.id > target.id ? '回退预览版本' : '激活预览版本',
        `${project}/${digest}（原基线 ${expected ?? '无'}）`);
      return {active: digest};
    });
  }

  function manifest(project, digest) {
    projectId(project);
    requireDigest(digest);
    const row = version(project, digest);
    check(row, 404, '预览版本不存在');
    const files = all('SELECT path,bytes,sha256 FROM preview_files WHERE project=? AND digest=?', project, digest);
    // SQLite BINARY 使用 UTF-8 顺序，协议使用 JavaScript 的 UTF-16 顺序。
    files.sort((a, b) => (a.path > b.path) - (a.path < b.path));
    return {version: row.version, entry: row.entry, routes: JSON.parse(row.routes),
      files: files.map(({path, bytes, sha256}) => ({path, bytes, sha256}))};
  }

  function read(project, digest, path) {
    projectId(project);
    requireDigest(digest);
    filePath(path);
    const row = one(`SELECT f.bytes,f.sha256,b.content FROM preview_files f JOIN preview_blobs b USING(project,sha256)
      WHERE f.project=? AND f.digest=? AND f.path=?`, project, digest, path);
    check(row, 404, '预览文件不存在');
    const data = Buffer.from(row.content.buffer, row.content.byteOffset, row.content.byteLength);
    check(data.length === row.bytes && hash(data) === row.sha256, 500, '预览文件未通过完整性检查');
    return data;
  }

  return {list, publish, activate, manifest, read};
}

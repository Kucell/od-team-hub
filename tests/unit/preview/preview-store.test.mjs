import {versionTree} from '../../../src/preview-shell.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash, openStore} from '../../../src/store.mjs';
import {previewStore} from '../../../src/preview-store.mjs';

const status = code => error => error.status === code;
const entry = 'index.html';
const project = 'sam-project';
const actor = 42;
const digestOf = value => hash(JSON.stringify(value));

function fixture(t) {
  mkdirSync(fileURLToPath(new URL('../../../.test-tmp/', import.meta.url)), {recursive: true});
  const dir = mkdtempSync(fileURLToPath(new URL('../../../.test-tmp/preview-store-test-', import.meta.url)));
  const connections = [];
  t.after(() => {
    for (const store of connections) store.db.close();
    rmSync(dir, {recursive: true, force: true});
  });
  function connect() {
    const store = openStore(dir);
    connections.push(store);
    return {store, preview: previewStore(store)};
  }
  return {...connect(), connect};
}

function candidate(version = 'r1') {
  const page = '开关.html';
  const route = 'views/Detail.html?tab=safety&variant=B#section';
  const routes = {[page]: route, [entry]: ''};
  const contents = {
    'static/\uE000.html': 'Private use',
    'static/\u{10000}.html': 'Supplementary plane',
    'static/DEV-02_开关提案.html': 'P-041 repeatCount pressAnimationEffect',
    ['static/' + page]: '静态开关',
    'static/assets/asset.svg': '<svg/>',
    'interactive/assets/theme.css': 'body { margin: 0 }',
    'interactive/assets/module.js': 'export {}',
    'interactive/assets/font.woff2': Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff]),
    'interactive/views/Detail.html': '<h1>开关</h1>',
    ['interactive/' + entry]: `<h1>${version}</h1>`,
    ['static/' + entry]: '<h1>参考</h1>'
  };
  return bundle(version, routes, contents);
}

function bundle(version, routes, contents) {
  const blobs = {};
  const files = Object.entries(contents).map(([path, text]) => {
    const data = Buffer.from(text);
    const sha256 = hash(data);
    blobs[sha256] = data.toString('base64');
    return {sha256, bytes: data.length, path};
  });
  const manifest = {files, routes, entry, version};
  const canonical = {
    version, entry,
    routes: Object.fromEntries(Object.keys(routes).sort().map(key => [key, routes[key]])),
    files: Object.keys(contents).sort().map(name => {
      const data = Buffer.from(contents[name]);
      return {path: name, bytes: data.length, sha256: hash(data)};
    })
  };
  return {manifest, blobs, canonical, digest: digestOf(canonical), contents};
}

test('候选采用 UTF-16 规范摘要，候选和同版开发资料可独立读取', t => {
  const {preview, store} = fixture(t);
  const r1 = candidate();
  assert.deepEqual(preview.list(project), {active: null, versions: []});
  assert.deepEqual(preview.publish(project, actor, null, r1.manifest, r1.blobs), {digest: r1.digest, unchanged: false});
  const state = preview.list(project);
  assert.equal(state.active, null);
  assert.deepEqual(state.versions, [{version: 'r1', digest: r1.digest, created: state.versions[0].created,
    entry, routes: r1.canonical.routes}]);
  assert.ok(Number.isSafeInteger(state.versions[0].created));
  assert.deepEqual(preview.manifest(project, r1.digest), r1.canonical);
  assert.equal(digestOf(preview.manifest(project, r1.digest)), r1.digest);
  for (const [path, data] of Object.entries(r1.contents)) {
    const read = preview.read(project, r1.digest, path);
    assert.ok(Buffer.isBuffer(read));
    assert.deepEqual(read, Buffer.from(data));
  }
  const shuffled = {...r1.manifest,
    routes: Object.fromEntries(Object.entries(r1.manifest.routes).reverse()), files: [...r1.manifest.files].reverse()};
  assert.deepEqual(preview.publish(project, actor, null, shuffled, {}), {digest: r1.digest, unchanged: true});
  assert.equal(store.one('SELECT COUNT(*) AS n FROM audit').n, 1);
  assert.throws(() => preview.manifest('other', r1.digest), status(404));
  assert.throws(() => preview.read('other', r1.digest, 'static/' + entry), status(404));
  assert.throws(() => preview.read(project, r1.digest, 'static/absent.html'), status(404));
});

test('跨连接核对基线，按项目复用散列，切换和回退保留版本及审计', t => {
  const {store, preview, connect} = fixture(t);
  const peer = connect().preview;
  const r1 = candidate();
  const r2 = candidate('r2');
  const delta = Object.fromEntries(Object.entries(r2.blobs).filter(([sha256]) => !Object.hasOwn(r1.blobs, sha256)));
  assert.equal(Object.keys(delta).length, 1);
  preview.publish(project, actor, null, r1.manifest, r1.blobs);
  assert.deepEqual(peer.activate(project, actor, null, r1.digest), {active: r1.digest});
  assert.throws(() => preview.publish(project, actor, null, r2.manifest, delta), status(409));
  assert.throws(() => preview.publish(project, actor, null, r1.manifest, {}), status(409));
  assert.throws(() => peer.publish('other', actor, null, r1.manifest, {}), status(400));
  assert.deepEqual(peer.publish(project, actor, r1.digest, r2.manifest, delta), {digest: r2.digest, unchanged: false});
  assert.equal(preview.list(project).active, r1.digest);
  assert.throws(() => peer.activate('other', actor, null, r1.digest), status(404));
  assert.throws(() => peer.activate(project, actor, r1.digest, '0'.repeat(64)), status(404));
  assert.deepEqual(peer.activate(project, actor, r1.digest, r2.digest), {active: r2.digest});
  assert.throws(() => preview.activate(project, actor, r1.digest, r2.digest), status(409));
  assert.deepEqual(preview.activate(project, actor, r2.digest, r1.digest), {active: r1.digest});
  assert.deepEqual(preview.activate(project, actor, r1.digest, r1.digest), {active: r1.digest});
  const {active, versions} = peer.list(project);
  assert.equal(active, r1.digest);
  assert.deepEqual(versions.map(row => row.digest), [r2.digest, r1.digest]);
  assert.equal(peer.read(project, r2.digest, 'interactive/' + entry).toString(), '<h1>r2</h1>');
  assert.equal(store.one('SELECT COUNT(*) AS n FROM preview_blobs WHERE project=?', project).n,
    Object.keys(r1.blobs).length + 1);
  const audit = store.all('SELECT uid,action,target FROM audit ORDER BY id');
  assert.deepEqual(audit.map(row => row.action), ['发布预览候选', '激活预览版本', '发布预览候选', '激活预览版本', '回退预览版本']);
  assert.ok(audit.every(row => row.uid === actor && row.target.startsWith(project + '/')));
  assert.ok(audit.at(-1).target.includes(r2.digest));
});

test('拒绝不安全路径、目录冲突、未知类型和无效路由', t => {
  const {preview} = fixture(t);
  const {manifest, blobs} = candidate();
  const [file] = manifest.files;
  for (const path of ['interactive/../a.html', 'interactive///a.html', 'interactive/%2e%2e/a.html',
    'interactive/a\\b.html', 'interactive/C:/a.html', 'interactive/aux.html', 'interactive/.env.json',
    'interactive/a./b.html', 'interactive/a\u200Bb.html', 'interactive/denied.exe', 'outside/page.html',
    'static/secrets.json', 'interactive/assets/credentials.json', 'interactive/cafe\u0301.html', 'interactive/views/detail.HTML',
    'interactive/VIEWS/alternate.html', 'interactive/views/Detail.html/nested.html', file.path]) {
    assert.throws(() => preview.publish(project, actor, null,
      {...manifest, files: [...manifest.files, {...file, path}]}, blobs), status(400), path);
  }
  for (const route of ['#views/Detail.html', 'https://invalid.test/views/Detail.html', 'views/../views/Detail.html',
    'views/Unknown.html', 'views/Detail.html?bad=\r', '']) {
    assert.throws(() => preview.publish(project, actor, null,
      {...manifest, routes: {...manifest.routes, '开关.html': route}}, blobs), status(400), route);
  }
  for (const key of ['DEV-02_开关提案.html', 'assets/asset.svg', '不存在.html']) {
    assert.throws(() => preview.publish(project, actor, null,
      {...manifest, routes: {...manifest.routes, [key]: 'views/Detail.html'}}, blobs), status(400));
  }
  assert.throws(() => preview.publish(project, actor, null, {...manifest, routes: {'开关.html': ''}}, blobs), status(400));
  assert.throws(() => preview.publish(project, actor, null, {...manifest, files: manifest.files.slice(0, -1)}, blobs), status(400));
  assert.throws(() => preview.publish(project + '\n', actor, null, manifest, blobs), status(400));
  assert.throws(() => preview.publish(project, actor, undefined, manifest, blobs), status(400));
  assert.throws(() => preview.read(project, 'a'.repeat(64) + '\n', 'static/' + entry), status(400));
  assert.deepEqual(preview.list(project), {active: null, versions: []});
});

test('拒绝超量、大小不一致、清单外内容和非规范 Base64', t => {
  const {preview, store} = fixture(t);
  const {manifest, blobs, digest} = bundle('r1', {[entry]: ''}, {
    ['interactive/' + entry]: 'a', ['static/' + entry]: 'a', 'interactive/empty.js': ''
  });
  const large = 8 * 1024 * 1024;
  const withFiles = (...extra) => ({...manifest, files: [...manifest.files, ...extra]});
  const record = (i, bytes) => ({path: `interactive/extra${i}.html`, bytes, sha256: 'd'.repeat(64)});
  assert.throws(() => preview.publish(project, actor, null, withFiles(record(0, large + 1)), blobs), status(413));
  assert.throws(() => preview.publish(project, actor, null,
    withFiles(...Array.from({length: 17}, (_, i) => record(i, large))), blobs), status(413));
  assert.throws(() => preview.publish(project, actor, null,
    withFiles(...Array.from({length: 1000}, (_, i) => record(i, 1))), blobs), status(413));
  assert.throws(() => preview.publish(project, actor, null,
    withFiles({...record(1, 2), sha256: hash('a')}), blobs), status(400));
  assert.throws(() => preview.publish(project, actor, null, manifest, {...blobs, [hash('extra')]: 'eA=='}), status(400));
  for (const encoded of ['YQ', 'YQ=', 'YQ=\n', 'Y!==', 'YR==', 'Yg==', 'YWJj', 'YQ==\n']) {
    assert.throws(() => preview.publish(project, actor, null, manifest, {...blobs, [hash('a')]: encoded}), status(400));
  }
  assert.equal(store.one('SELECT COUNT(*) AS n FROM preview_blobs').n, 0);
  assert.equal(preview.publish(project, actor, null, manifest, blobs).digest, digest);
  assert.equal(preview.read(project, digest, 'interactive/empty.js').length, 0);
  assert.throws(() => preview.publish(project, actor, null, manifest, {...blobs, [hash('a')]: 'Yg=='}), status(400));
});

test('写入或审计失败时回滚索引、内容与基线，读取时识别损坏的内容', t => {
  const {preview, store} = fixture(t);
  const r1 = candidate();
  const r2 = candidate('r2');
  const last = Object.keys(r1.blobs).at(-1);
  assert.throws(() => preview.publish(project, actor, null, r1.manifest,
    {...r1.blobs, [last]: 'X'.repeat(r1.blobs[last].length)}), status(400));
  assert.equal(store.one('SELECT COUNT(*) AS n FROM preview_blobs').n, 0);
  store.db.exec("CREATE TRIGGER fail_preview_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'audit denied'); END");
  assert.throws(() => preview.publish(project, actor, null, r1.manifest, r1.blobs), /audit denied/);
  for (const table of ['preview_versions', 'preview_files', 'preview_blobs', 'preview_active', 'audit']) {
    assert.equal(store.one(`SELECT COUNT(*) AS n FROM ${table}`).n, 0);
  }
  store.db.exec('DROP TRIGGER fail_preview_audit');
  preview.publish(project, actor, null, r1.manifest, r1.blobs);
  preview.activate(project, actor, null, r1.digest);
  preview.publish(project, actor, r1.digest, r2.manifest, r2.blobs);
  store.db.exec("CREATE TRIGGER fail_preview_audit BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'audit denied'); END");
  assert.throws(() => preview.activate(project, actor, r1.digest, r2.digest), /audit denied/);
  assert.equal(preview.list(project).active, r1.digest);
  const path = 'static/' + entry;
  const file = r1.manifest.files.find(file => file.path === path);
  store.run('UPDATE preview_blobs SET content=zeroblob(?) WHERE project=? AND sha256=?', file.bytes, project, file.sha256);
  assert.throws(() => preview.read(project, r1.digest, path), status(500));
});

test('版本目录只取固定路由，重名路径去重，未列出的版本页面单列',()=>{
  const html='<details><summary>设备</summary><table><tr><td>A.html</td><td>A.html</td><td>未授权.html</td></tr></table></details>';
  assert.deepEqual(versionTree(html,{'index.html':'','A.html':'a','B.html':'b'}),
    [['设备',['A.html']],['其他页面',['B.html']]]);
});
const releaseDir = process.env.OD_PREVIEW_R1;
test('r1 实包的 399 份文件逐一核对发布和回读摘要', {skip: !releaseDir}, t => {
  const {preview} = fixture(t);
  const archive = join(releaseDir, 'interactive.zip');
  const source = JSON.parse(readFileSync(join(releaseDir, 'source-manifest.json')));
  const release = JSON.parse(readFileSync(join(releaseDir, 'release.json')));
  const routes = JSON.parse(readFileSync(join(releaseDir, 'routes.json')));
  const archivePaths = execFileSync('unzip', ['-Z1', archive], {encoding: 'utf8'}).trimEnd().split(/\r?\n/);
  assert.deepEqual(archivePaths.filter(path => !path.endsWith('/')).sort(), Object.keys(source.files).sort());
  const manifest = {version: release.version, entry: release.entry, routes: {[entry]: '',
    ...Object.fromEntries(routes.map(({name, source}) => [name, source]))}, files: []};
  const blobs = {};
  function add(path, sha256, data) {
    assert.equal(hash(data), sha256, path);
    manifest.files.push({path, bytes: data.length, sha256});
    blobs[sha256] = data.toString('base64');
  }
  for (const {path, bytes, sha256} of release.files) {
    const data = readFileSync(join(releaseDir, 'payload', path));
    assert.equal(data.length, bytes, path);
    add('static/' + path, sha256, data);
  }
  for (const [path, sha256] of Object.entries(source.files)) {
    add('interactive/' + path, sha256, execFileSync('unzip', ['-p', archive, path], {maxBuffer: 8 * 1024 * 1024}));
  }
  assert.equal(manifest.files.length, 399);
  assert.equal(Object.keys(manifest.routes).length, 183);
  const groups=versionTree(readFileSync(join(releaseDir,'payload',entry),'utf8'),manifest.routes);
  const files=groups.flatMap(([,items])=>items);
  assert.deepEqual(files.sort(),Object.keys(manifest.routes).filter(name=>name!==entry).sort());
  const switches=groups.find(([name])=>name.startsWith('M05'))[1];
  for(const name of ['M05-01_068_开关.html','M05-01_132_开关-行为反馈.html'])assert.ok(switches.includes(name));
  assert.equal(manifest.files.filter(file => file.path.startsWith('static/DEV-')).length, 12);
  const {digest, unchanged} = preview.publish(project, actor, null, manifest, blobs);
  assert.equal(unchanged, false);
  assert.equal(digest, 'aa17b55bb2b6c2a4da4aadfed0b81de84fc8d67938c23662f108b6dca40acdd0');
  assert.equal(digestOf(preview.manifest(project, digest)), digest);
  for (const {path, bytes, sha256} of manifest.files) {
    const data = preview.read(project, digest, path);
    assert.equal(data.length, bytes, path);
    assert.equal(hash(data), sha256, path);
  }
  assert.deepEqual(preview.activate(project, actor, null, digest), {active: digest});
  t.diagnostic(`20261217-r1 ${digest}`);
});

// Official Studio bundle taxonomy for the team design-page sidebar.
// Reads the active preview project's interactive/index.html bundle (read-only),
// maps it onto the daemon index and returns a stable module -> capability -> group -> item tree.

import {normalizeControlCatalog} from './control-catalog.mjs';

const ENTRY = 'index.html';
const BUNDLE_PATH = 'interactive/index.html';
const DIGEST = /^[0-9a-f]{64}$/;

// Daemon-only pages (PLAN-A §3.2). Keys are daemon file paths; values carry the target
// capability/group and whether the cross-module placement still needs review.
const RELOCATED = {
  'M01-02_002_属性面板融合状态.html': ['M01-02', '工作区布局'],
  'M01-02_002_工作台交互设计.html': ['M01-02', '工作区布局'],
  'M01-02_003_工作台面板与工具组.html': ['M01-02', '工作区布局'],
  'M02-02_005_连接列表.html': ['M02-02', '表管理与设置'],
  'M03-02_025_默认变量表.html': ['M03-02', '表管理与设置'],
  'M05-01_173_状态图片开启.html': ['M05-01', '组件与交互'],
  'M05-01_174_状态图片关闭.html': ['M05-01', '组件与交互'],
  'M05-01_175_画布空选.html': ['M04-01', '编辑与确认', true],
  'M05-01_176_记录与声音.html': ['M05-01', '操作反馈评审'],
  'M05-03_177_交互对照-B.html': ['M05-03', '组件与交互'],
  'M05-03_178_交互对照-C.html': ['M05-03', '组件与交互'],
  'M05-03_179_交互对照-D.html': ['M05-03', '组件与交互'],
  'M06-01_180_周期.html': ['M10-01', '编辑与确认', true],
  'M11业务模块/M11-01_Lua脚本.html': ['M11-01', '编辑与确认', true],
  // 现网 daemon 于 2026-12-22 新增；官方有 M12-01 能力但无分组条目，直挂能力节点。
  'M12-01_用户与角色.html': ['M12-01', ''],
  // 现网 daemon 于 2026-12-23 新增；官方有 M09-01 能力但无分组条目，直挂能力节点。
  'M09-01_配方.html': ['M09-01', ''],
  'M08-01_148_数据记录组-预览.html': ['M08-01', '记录组配置'],
  'DS_156_通用组件-2.html': ['M05-01', '组件与交互'],
};

// Bundle-only pages (PLAN-A §3.3): present in the official Studio preview, absent from the
// daemon workspace. They stay visible as read-only items with their official group.
const BUNDLE_ONLY = {
  'pages/P-M01/P-M01-20_91-3633.html': ['M01-02', '工作区布局'],
  'pages/P-M05/P-M05-14_220-10087.html': ['M02-02', '表管理与设置'],
  'pages/P-M02/P-M02-13_220-10244.html': ['M03-02', '表管理与设置'],
  'pages/P-M02/P-M02-24_223-4054.html': ['M08-01', '记录组配置'],
};

// The bundle keeps design/templates/reference as pseudo sections without capabilities.
const PSEUDO = {
  design: ['M05', 'M05-01'],
  templates: ['M01', 'M01-02'],
  reference: ['M05', 'M05-01'],
};

const NOTES = [
  'M05-04 未登记于官方 capabilities，能力名取 map.proposedCapabilities（安全配置），标记为拟增',
  '3 条跨模块归位待确认：M05-01_175_画布空选→M04-01、M06-01_180_周期→M10-01、M11-01_Lua脚本→M11-01',
  '4 条图 2 独有条目在 daemon 不可达，以只读条目单列，不计入可达页',
  '19 条无 cap 的伪 section（design/templates/reference）归入官方模块与能力',
  '分组口径与 Studio 一致采用 folder||family：25 个不同组名、31 个分组节点（PLAN-A 的 21 为仅 entry.folder 口径）',
  '22 条无 folder/family 的条目直接挂在能力节点下；其余条目全部落在官方分组',
  '评审角标只来自 design_pages / design_catalog；不消费 bundle.development 作为角标状态',
  '73 条锚点级条目保留 anchor 元数据，跳转使用匹配到的 daemon 页面文件',
];

const stripTags = value => value.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const shortTitle = value => (value || '').replace(/^[PT]-M\d+-\S+\s+/, '').replace(/^(交互)?候选 · /, '');
const norm = value => (value || '')
  .replace(/^P-M\d+-\d+\s+/, '')
  .replace(/^T-DS\d+\s+/, '')
  .replace(/^(交互)?候选\s*[·・]?\s*/, '')
  .replace(/^候选/, '')
  .replace(/[·・\s／/（）()「」【】《》:：,，、.。·\-—_]/g, '')
  .toLowerCase();
const bundleMain = entry => norm(entry.title.split('·')[0].split('・')[0]);

function lcs(a, b) {
  let best = '';
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j <= a.length; j++) {
      const part = a.slice(i, j);
      if (part.length > best.length && b.includes(part)) best = part;
    }
  }
  return best;
}

function failure(reason) {
  return {ok: false, reason, fallback: 'legacy', counts: null};
}

function fail(reason, message) {
  return Object.assign(new Error(message || reason), {code: reason});
}

export function parseBundle(html) {
  if (typeof html !== 'string' || !html) throw fail('bundle-unavailable');
  const marker = 'const bundle=';
  const at = html.indexOf(marker);
  if (at < 0) throw fail('bundle-unavailable');
  const start = at + marker.length;
  if (html[start] !== '{') throw fail('bundle-parse-error');
  let depth = 0, end = -1, inString = false, escaped = false;
  for (let k = start; k < html.length; k++) {
    const ch = html[k];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = k + 1; break; }
    }
  }
  if (end < 0) throw fail('bundle-parse-error');
  let bundle;
  try { bundle = JSON.parse(html.slice(start, end)); }
  catch { throw fail('bundle-parse-error'); }
  if (!bundle || !Array.isArray(bundle.entries) || !bundle.map || typeof bundle.map.modules !== 'object' ||
      typeof bundle.map.capabilities !== 'object') throw fail('bundle-parse-error');
  return bundle;
}

function parseIndex(html, allowed) {
  const index = new Map();
  if (typeof html !== 'string') return index;
  for (const details of html.matchAll(/<details[^>]*>([\s\S]*?)<\/details>/g)) {
    const heading = stripTags((details[1].match(/<summary[^>]*>([\s\S]*?)<\/summary>/) || [, ''])[1]);
    for (const row of details[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]/g)].map(cell => stripTags(cell[1]));
      const column = cells.findIndex(cell => /\.html?$/i.test(cell));
      if (column < 0) continue;
      const file = cells[column];
      if (!allowed.has(file) || index.has(file)) continue;
      const base = file.replace(/\.html?$/i, '').split('/').pop();
      const match = base.match(/^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*?)_(\d+)_(.*)$/);
      index.set(file, {file, group: heading, code: match ? match[1] : '', seq: match ? match[2] : '', title: match ? match[3] : base, cells});
    }
  }
  return index;
}

// Pure normalization: bundle + authorized daemon file list + daemon root index HTML -> taxonomy.
export function normalizeTaxonomy({bundle, daemonFiles, homeHtml}) {
  if (!Array.isArray(daemonFiles) || !daemonFiles.length) throw fail('daemon-unavailable');
  const entries = bundle.entries;
  const allowed = new Set(daemonFiles);
  const index = parseIndex(homeHtml, allowed);
  const pool = entries.map(entry => ({b: entry, main: bundleMain(entry), full: norm(entry.title)}));
  const lookup = new Map();
  for (const {b, main, full} of pool) {
    for (const key of [main, full]) {
      if (!key) continue;
      if (!lookup.has(key)) lookup.set(key, []);
      lookup.get(key).push(b);
    }
  }
  const used = new Set();
  const containHit = (daemon, sameCapOnly) => {
    const target = norm(daemon.title);
    if (!target) return null;
    let best = null;
    for (const {b, main, full} of pool) {
      if (used.has(b)) continue;
      if (sameCapOnly && b.cap !== daemon.code) continue;
      let score = -1;
      if (full.includes(target) || (target.includes(main) && main.length >= 4)) score = Math.min(full.length, target.length);
      else {
        const part = lcs(target, full);
        if (part.length >= 4) score = part.length;
      }
      if (score < 0) continue;
      score -= Math.abs(full.length - target.length) / 1000;
      if (!best || score > best.score) best = {b, score};
    }
    return best ? best.b : null;
  };

  const matched = [], daemonOnly = [];
  const how = {};
  for (const file of index.keys()) {
    const daemon = index.get(file);
    const key = norm(daemon.title);
    const candidates = (lookup.get(key) || []).filter(entry => !used.has(entry));
    const sameCap = candidates.find(entry => entry.cap === daemon.code);
    const anyCap = sameCap ? null : candidates[0];
    let hit = null, method = '';
    if (sameCap) { hit = sameCap; method = '精确'; }
    else if (anyCap) { hit = anyCap; method = '精确(异cap)'; }
    else {
      hit = containHit(daemon, true);
      if (hit) method = '近似(同cap)';
      else { hit = containHit(daemon, false); if (hit) method = '近似(跨cap)'; }
    }
    if (hit) { used.add(hit); matched.push({daemon, bundle: hit, how: method}); how[method] = (how[method] || 0) + 1; }
    else daemonOnly.push(daemon);
  }
  const hitByEntry = new Map(matched.map(pair => [pair.bundle, pair.daemon]));
  const bundleOnly = entries.filter(entry => !used.has(entry));

  const items = [];
  const modulesMap = bundle.map.modules;
  entries.forEach((entry, order) => {
    const pseudo = Object.hasOwn(PSEUDO, entry.section) && !entry.cap ? PSEUDO[entry.section] : null;
    const module = pseudo ? pseudo[0] : entry.section;
    let cap = entry.cap || (pseudo ? pseudo[1] : null);
    let group = entry.folder || entry.family || '';
    if (!Object.hasOwn(modulesMap, module)) throw fail('unknown-module');
    const daemon = hitByEntry.get(entry);
    let file, reachable, readonly = false;
    if (daemon) { file = daemon.file; reachable = true; }
    else {
      file = entry.file;
      reachable = false;
      readonly = true;
      const target = BUNDLE_ONLY[entry.file];
      if (target) { cap = target[0]; group = target[1]; }
    }
    if (!cap) throw fail('unknown-capability');
    const anchorAt = entry.file.indexOf('#');
    items.push({
      order, key: entry.key || '', module, cap, group, section: entry.section || '',
      title: entry.title || '', name: entry.name || shortTitle(entry.title), file,
      bundleFile: entry.file, anchor: anchorAt >= 0 ? entry.file.slice(anchorAt + 1) : '',
      reachable, readonly, relocated: false, pending: false, origin: 'bundle',
      keywords: [entry.keywords, entry.control, entry.detailType].filter(Boolean).join(' ').slice(0, 400),
    });
  });
  for (const daemon of daemonOnly) {
    const target = RELOCATED[daemon.file];
    if (!target) throw fail('relocation-missing', '未登记的 daemon 独有页面: ' + daemon.file);
    const [cap, group, pending = false] = target;
    const module = cap.split('-')[0];
    if (!Object.hasOwn(modulesMap, module)) throw fail('unknown-module');
    items.push({
      order: items.length, key: '', module, cap, group, section: '',
      title: daemon.title, name: daemon.title, file: daemon.file, bundleFile: '', anchor: '',
      reachable: true, readonly: false, relocated: true, pending: !!pending, origin: 'daemon', keywords: '',
    });
  }

  const capabilities = {...bundle.map.capabilities, ...(bundle.map.proposedCapabilities || {})};
  const proposed = bundle.map.proposedCapabilities || {};
  const modules = [];
  let assigned = 0;
  for (const [id, name] of Object.entries(modulesMap)) {
    const caps = [
      ...Object.keys(bundle.map.capabilities).filter(code => code.startsWith(id + '-')),
      ...Object.keys(proposed).filter(code => code.startsWith(id + '-')),
    ];
    const capabilityNodes = caps.map(code => {
      const children = items.filter(item => item.module === id && item.cap === code);
      assigned += children.length;
      const grouped = new Map();
      const direct = [];
      for (const item of children) {
        if (!item.group) { direct.push(item); continue; }
        if (!grouped.has(item.group)) grouped.set(item.group, []);
        grouped.get(item.group).push(item);
      }
      return {
        id: code, name: capabilities[code] || code, proposed: Object.hasOwn(proposed, code),
        groups: [...grouped].map(([group, list]) => ({name: group, items: list})), items: direct,
      };
    });
    modules.push({id, name, capabilities: capabilityNodes});
  }
  if (assigned !== items.length) throw fail('unassigned-items');

  const groupList = modules.flatMap(module => module.capabilities.flatMap(cap => cap.groups));
  const counts = {
    modules: modules.length,
    capabilities: Object.keys(bundle.map.capabilities).length,
    proposed: Object.keys(proposed).length,
    groups: groupList.length,
    groupNames: new Set(groupList.map(group => group.name)).size,
    items: items.length,
    reachable: items.filter(item => item.reachable).length,
    readonly: items.filter(item => item.readonly).length,
    relocated: items.filter(item => item.relocated).length,
    pending: items.filter(item => item.pending).length,
    anchors: items.filter(item => item.anchor).length,
    ungrouped: modules.flatMap(module => module.capabilities.flatMap(cap => cap.items)).length,
    matched: matched.length,
    daemonOnly: daemonOnly.length,
    bundleOnly: bundleOnly.length,
    unmatched: items.filter(item => !item.reachable && !item.readonly).length,
    indexSkipped: [...new Set([...index.keys()])].length ? Math.max(0, 184 - index.size) : 0,
    matchHow: how,
  };
  // The root index is the daemon's directory of pages; compare against its authorized rows.
  counts.indexRows = index.size;
  delete counts.indexSkipped;
  return {
    ok: true, version: 'taxonomy-v1', source: {project: null, digest: null},
    modules, counts, pending: bundle.map.directory?.pending || {}, notes: [...NOTES],
  };
}

function hasTable(store, name) {
  return !!store.one("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?", name);
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Buffer.from(value);
  if (value && typeof value === 'object') return Buffer.from(Object.values(value));
  return Buffer.from(String(value ?? ''), 'utf8');
}

function previewSource(store, project) {
  try {
    if (!hasTable(store, 'preview_active')) return {reason: 'no-preview'};
    const active = store.one('SELECT digest FROM preview_active WHERE project=?', project);
    if (!active || typeof active.digest !== 'string' || !DIGEST.test(active.digest)) return {reason: 'no-preview'};
    if (!hasTable(store, 'preview_files') || !hasTable(store, 'preview_blobs')) return {reason: 'bundle-unavailable'};
    const row = store.one(`SELECT b.content AS content FROM preview_files f JOIN preview_blobs b USING(project,sha256)
      WHERE f.project=? AND f.digest=? AND f.path=?`, project, active.digest, BUNDLE_PATH);
    if (!row || row.content == null) return {reason: 'bundle-unavailable'};
    const data = toBuffer(row.content);
    if (!data.length) return {reason: 'bundle-unavailable'};
    return {digest: active.digest, html: data.toString('utf8')};
  } catch {
    return {reason: 'bundle-unavailable'};
  }
}

const cache = new Map();

export async function buildTaxonomy(store, od, {project, uid, alive = () => true} = {}) {
  const source = previewSource(store, project);
  if (source.reason) return failure(source.reason);
  const key = 'taxonomy:' + project + ':' + source.digest;
  if (cache.has(key)) return cache.get(key);
  let bundle;
  try { bundle = parseBundle(source.html); }
  catch (e) { return failure(e.code === 'bundle-unavailable' ? 'bundle-unavailable' : 'bundle-parse-error'); }
  if (typeof od?.call !== 'function') return failure('daemon-unavailable');
  let files, home;
  try {
    const listed = await od.call(uid, 'list_files', {project}, alive);
    files = listed && Array.isArray(listed.files) ? listed.files : null;
    const root = await od.call(uid, 'get_file', {project, path: ENTRY}, alive);
    home = root && typeof root.content === 'string' ? root.content : null;
  } catch (e) {
    return failure(e?.status === 403 ? 'forbidden' : 'daemon-unavailable');
  }
  if (!files || !home) return failure('daemon-unavailable');
  let result;
  try { result = normalizeTaxonomy({bundle, daemonFiles: files, homeHtml: home}); }
  catch (e) { return failure(e?.code || 'bundle-parse-error'); }
  result.controls = normalizeControlCatalog({files});
  result.source = {project, digest: source.digest};
  cache.set(key, result);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return result;
}

// Test seam: drop cached taxonomy trees (used by unit tests and after a preview digest change).
export function clearTaxonomyCache() { cache.clear(); }

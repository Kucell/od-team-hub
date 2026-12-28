// Control library view model for the team design-page sidebar.
// Group order, memberships and display names come from control-catalog-data.mjs,
// generated from the upstream catalog definitions. Counts are always computed from the data
// arrays; page targets are resolved live against the project's HTML files by
// normalized display-name match and never fabricated when missing.
import data from './control-catalog-data.mjs';

const norm = value => String(value || '')
  .replace(/[^0-9A-Za-z\u4e00-\u9fff]/g, '')
  .toLowerCase();

function pageIndex(files) {
  const index = new Map();
  for (const file of files) {
    if (!/\.html?$/i.test(file)) continue;
    const base = file.split('/').pop().replace(/\.html?$/i, '');
    const match = /^(?:[A-Za-z0-9]+-\d+|[A-Za-z]+)_\d+_(.*)$/.exec(base);
    if (!match) continue;
    const key = norm(match[1]);
    if (key && !index.has(key)) index.set(key, file);
  }
  return index;
}

export function normalizeControlCatalog({files} = {}) {
  const list = Array.isArray(files) ? files.filter(file => typeof file === 'string') : [];
  const index = pageIndex(list);
  const mapItem = item => {
    const file = index.get(norm(item.name)) || null;
    return {type: item.type, name: item.name, file, reachable: !!file};
  };
  const groups = data.groups.map(group => ({id: group.id, name: group.name, items: group.items.map(mapItem)}));
  const compatibility = data.compatibility.map(mapItem);
  const visible = groups.flatMap(group => group.items);
  const all = [...visible, ...compatibility];
  return {
    ok: true,
    version: data.version,
    source: data.source,
    groups,
    compatibility,
    designOnly: data.designOnly,
    counts: {
      total: visible.length,
      groups: groups.map(group => ({id: group.id, name: group.name, count: group.items.length})),
      compatibility: compatibility.length,
      mapped: all.filter(item => item.reachable).length,
      unmatched: all.filter(item => !item.reachable).map(item => item.name),
    },
  };
}

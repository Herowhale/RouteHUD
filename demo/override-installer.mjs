import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const clients = new Map([
  ['clash-for-windows', { name: 'Clash for Windows（订阅预处理）', dirs: ['.config/clash'], file: 'profiles/list.yml', process: /^clash(?:[ -]?for[ -]?windows|_win)\.exe$/i }],
  ['sparkle', { name: 'Sparkle', dirs: ['sparkle'], file: 'profile.yaml', process: /^sparkle\.exe$/i }],
  ['mihomo-party', { name: 'Mihomo Party / Clash Party', dirs: ['mihomo-party', 'clash-party'], file: 'profile.yaml', process: /^(?:mihomo|clash)[ -]party\.exe$/i }],
  ['clash-verge-rev', { name: 'Clash Verge Rev', dirs: ['io.github.clash-verge-rev.clash-verge-rev'], file: 'profiles.yaml', process: /^clash-verge(?:-rev)?\.exe$/i }],
  ['flclash', { name: 'FlClash', dirs: ['com.follow/clash'], file: 'shared_preferences.json', process: /^flclash(?:core(?:[-_].*)?)?\.exe$/i }],
]);

export function installerClients(root, home) {
  const found = [];
  for (const [id, client] of clients) {
    const dir = id === 'clash-for-windows' ? home : root;
    if (!dir || !client.dirs.some(d => fs.existsSync(path.join(dir, d, client.file)))) continue;
    if (id === 'clash-for-windows' && !fs.existsSync(path.join(dir, '.config/clash/cfw-settings.yaml'))) continue;
    found.push({ id, name: client.name });
  }
  return found;
}

export function clientRunning(id, processes) {
  const client = clients.get(id);
  if (!client || !Array.isArray(processes) || !processes.length) throw new Error('process inventory unavailable');
  return processes.some(p => client.process.test(p.name));
}

class SetupError extends Error {}
function check(condition, message = '当前配置格式不受支持，请使用手动导入。') {
  if (!condition) throw new SetupError(message);
}

function safePath(root, rel) {
  const file = path.resolve(root, rel);
  check(file.startsWith(path.resolve(root) + path.sep));
  for (let p = file; p !== path.resolve(root); p = path.dirname(p)) {
    const stat = fs.lstatSync(p, { throwIfNoEntry: false });
    check(!stat?.isSymbolicLink(), '检测到链接目录，请使用手动导入。');
  }
  return file;
}

function read(file) {
  const text = fs.readFileSync(file, 'utf8');
  check(!text.includes('\uFFFD') && !text.includes('\0'));
  return text;
}

function identifier(value) {
  const match = /^(['"]?)([\w.-]+)\1$/.exec(value.trim());
  check(match && !['.', '..'].includes(match[2]));
  return match[2];
}

// Only edit the client-generated block lists. Keep unrelated YAML, comments and line endings intact.
function indexYaml(text, idKey, hasCurrent) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const headers = lines.flatMap((line, i) => /^items:\s*(?:\[\])?\s*$/.test(line) ? [i] : []);
  check(headers.length === 1);
  const header = headers[0];
  const current = lines.filter(l => /^current:/.test(l));
  if (hasCurrent) check(current.length === 1, '请先在客户端选择订阅。');
  const entries = [];
  let end = header + 1;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^[^\s-]/.test(line)) break;
    const item = /^( *)- (id|uid):\s*(.+)$/.exec(line);
    if (!item) {
      check(entries.length && line.startsWith(entries[0].indent + '  '));
      continue;
    }
    check(item[2] === idKey && (!entries.length || entries[0].indent === item[1]));
    const id = identifier(item[3]);
    check(!entries.some(x => x.id === id));
    entries.push({ id, start: end, indent: item[1] });
  }
  check(entries.length ? !lines[header].includes('[]') : !hasCurrent);
  for (const [i, item] of entries.entries()) {
    item.end = entries[i + 1]?.start ?? end;
    item.body = lines.slice(item.start + 1, item.end);
  }
  const currentId = hasCurrent ? identifier(current[0].slice(8)) : null;
  const profile = entries.find(e => e.id === currentId);
  if (hasCurrent) check(profile && profile.id !== 'default', '无法定位当前订阅，请选择一个有效订阅。');
  const serialize = () => (text.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join(newline);
  return { header, lines, entries, profile, serialize };
}

function field(item, key, level = 1) {
  const prefix = item.indent + '  '.repeat(level) + key + ':';
  const values = item.body.filter(line => line.startsWith(prefix));
  check(values.length === 1);
  return identifier(values[0].slice(prefix.length));
}

function exactFlProfile(prefs) {
  const parse = raw => JSON.parse(raw, (key, value, context) => {
    if (key === 'currentProfileId' && typeof value === 'number') return context.source;
    return value;
  });
  const config = parse(prefs)['flutter.config'];
  const profile = (typeof config === 'string' ? parse(config) : config)?.currentProfileId;
  check(typeof profile === 'string' && /^\d{1,19}$/.test(profile), '无法精确定位 FlClash 当前订阅。');
  return profile;
}

function clashProfile(base, raw) {
  check(fs.existsSync(safePath(base, 'cfw-settings.yaml')));
  const list = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
  check(list.filter(line => /^files:\s*$/.test(line)).length === 1);
  const index = list.filter(line => /^index:/.test(line));
  check(index.length === 1 && /^index: +\d+\s*$/.test(index[0]), '请先在 Clash for Windows 中选中在线订阅。');
  const selected = Number(index[0].split(':')[1]);
  const items = list.flatMap((line, i) => /^  - time:/.test(line) ? [i] : []);
  check(items.length === list.filter(l => /^  - /.test(l)).length && selected < items.length);
  const body = list.slice(items[selected] + 1, items[selected + 1]);
  const urls = body.filter(line => /^    url:/.test(line));
  check(urls.length === 1, '只支持 Clash for Windows 在线订阅。');
  const match = /^    url:\s*(['"]?)(https?:\/\/[^'"\s\\]+)\1\s*$/i.exec(urls[0]);
  check(match, '只支持 Clash for Windows 在线订阅。');
  const url = match[2];
  check(list.filter(line => /^    url:/.test(line) && line.includes(url)).length === 1,
    '多个订阅使用相同地址，请手动添加预处理器。');
  const hash = createHash('sha256').update(url).digest('hex');
  return { profile: hash, url };
}

export function planOverride(root, id, home) {
  if (id === 'clash-for-windows') root = home;
  const client = clients.get(id);
  check(client && root, '该客户端暂不支持自动绑定。');
  const found = client.dirs.filter(d => fs.existsSync(safePath(root, path.join(d, client.file))));
  check(found.length === 1, '未找到唯一的本机配置目录，请使用手动导入。');
  const base = safePath(root, found[0]);
  const file = safePath(base, client.file);
  const raw = read(file);
  if (id === 'clash-for-windows') return { id, base, ...clashProfile(base, raw) };
  if (id === 'flclash') {
    check(fs.existsSync(safePath(base, 'database.sqlite')));
    return { id, base, profile: exactFlProfile(raw) };
  }
  const index = indexYaml(raw, id === 'clash-verge-rev' ? 'uid' : 'id', true);
  return { id, base, profile: index.profile.id, index, file, raw };
}

function isManaged(text) {
  return text.startsWith('// RouteHUD · mihomo 严格分流覆写') ||
    (text.includes('RouteLens') && text.includes('RL-Slot-') && text.includes('rl-direct') && text.includes('127.0.0.1:17080'));
}

function existing(file) {
  return fs.existsSync(file) ? read(file) : null;
}

function commitFiles(changes) {
  const backupId = randomUUID();
  const written = [];
  const pending = changes.filter(c => c.before !== c.after);
  for (const c of pending) {
    check(existing(c.file) === c.before, '文件已变化，请重新添加。');
    if (c.before !== null) fs.copyFileSync(c.file, c.file + '.routehud-backup-' + backupId, fs.constants.COPYFILE_EXCL);
  }
  try {
    for (const c of pending) {
      if (c.after === null) {
        check(existing(c.file) === c.before, '文件已变化，请重新操作。');
        if (fs.existsSync(c.file)) fs.unlinkSync(c.file);
        written.push(c);
        continue;
      }
      const temp = c.file + '.' + backupId + '.tmp';
      try {
        fs.writeFileSync(temp, c.after, { flag: 'wx' });
        check(existing(c.file) === c.before, '文件已变化，请重新添加。');
        fs.renameSync(temp, c.file);
        written.push(c);
      } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      }
    }
  } catch (error) {
    for (const c of written.reverse()) {
      if (c.after !== null && existing(c.file) !== c.after) continue;
      if (c.after === null && fs.existsSync(c.file)) continue;
      if (c.before === null) {
        if (fs.existsSync(c.file)) fs.unlinkSync(c.file);
      } else {
        fs.renameSync(c.file + '.routehud-backup-' + backupId, c.file);
      }
    }
    throw error;
  }
  return pending.length > 0;
}

function installParty(plan, script) {
  const { base, index, file, raw } = plan;
  const catalog = safePath(base, 'override.yaml');
  const previous = existing(catalog);
  const overrides = indexYaml(previous ?? 'items: []\n', 'id', false);
  const scriptFile = safePath(base, 'override/routehud.js');
  const old = existing(scriptFile);
  const item = overrides.entries.find(e => e.id === 'routehud');
  if (item) {
    check(field(item, 'name') === 'RouteHUD' && field(item, 'type') === 'local' &&
      field(item, 'ext') === 'js' && field(item, 'global') === 'false', '同名覆写已存在，请先检查。');
  } else {
    const indent = overrides.entries[0]?.indent ?? '  ';
    const block = ['- id: routehud', '  name: RouteHUD', '  type: local', '  ext: js', '  global: false',
      '  updated: ' + Date.now()].map(l => indent + l);
    overrides.lines[overrides.header] = 'items:';
    overrides.lines.splice(overrides.header + 1, 0, ...block);
  }
  check(old === null || isManaged(old), '同名脚本由其他程序管理，已停止。');
  const profile = index.profile;
  const prefix = profile.indent + '  ';
  const fields = profile.body.flatMap((line, i) => line.startsWith(prefix + 'override:') ? [i] : []);
  check(fields.length <= 1);
  if (!fields.length) {
    index.lines.splice(profile.start + 1, 0, prefix + 'override:', prefix + '  - routehud');
  } else {
    const line = profile.start + 1 + fields[0];
    const value = index.lines[line].slice(prefix.length + 'override:'.length).trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      const values = value.slice(1, -1).trim();
      const ids = values ? values.split(',').map(identifier) : [];
      if (!ids.includes('routehud')) index.lines[line] = prefix + 'override: [' + (values ? values + ', ' : '') + 'routehud]';
    } else {
      check(!value);
      const ids = [];
      let next = line + 1;
      while (next < profile.end && index.lines[next].startsWith(prefix + '  - ')) {
        ids.push(identifier(index.lines[next].slice(prefix.length + 4)));
        next++;
      }
      check(next >= profile.end || !index.lines[next].trim() || /^ *[\w-]+:/.test(index.lines[next]));
      if (!ids.includes('routehud')) index.lines.splice(next, 0, prefix + '  - routehud');
    }
  }
  fs.mkdirSync(path.dirname(scriptFile), { recursive: true });
  return commitFiles([
    { file: scriptFile, before: old, after: script },
    { file: catalog, before: previous, after: overrides.serialize() },
    { file, before: raw, after: index.serialize() },
  ]);
}

function installVerge({ base, index }, script) {
  const selected = field(index.profile, 'script', 2);
  check(selected !== 'Script' && index.entries.filter(e =>
    e.body.some(l => l.trim().startsWith('script:') && identifier(l.trim().slice(7)) === selected)).length === 1,
    '扩展脚本由多个订阅共享，请在客户端单独配置。');
  const item = index.entries.find(e => e.id === selected);
  check(item && field(item, 'type') === 'script');
  const name = field(item, 'file');
  check(/^[\w-]+\.js$/i.test(name) && index.entries.filter(e => e.body.some(l =>
    l.trim().startsWith('file:') && identifier(l.trim().slice(5)).toLowerCase() === name.toLowerCase())).length === 1);
  const target = safePath(base, path.join('profiles', name));
  const before = read(target);
  const template = before.replace(/^\s*\/\/.*$/gm, '').trim();
  check(!template || /^function\s+main\s*\(\s*(\w+)(?:,\s*\w+)?\s*\)\s*\{\s*return\s+\1\s*;?\s*\}$/.test(template) ||
    isManaged(before), '当前订阅已有自定义扩展脚本，已保留原内容，请手动合并。');
  return commitFiles([{ file: target, before, after: script }]);
}

function installFlClash({ base, profile }, script) {
  const { DatabaseSync } = require('node:sqlite');
  const file = safePath(base, 'database.sqlite');
  check(fs.existsSync(file));
  const db = new DatabaseSync(file);
  let created;
  try {
    const row = db.prepare('SELECT CAST(script_id AS TEXT) AS script FROM profiles WHERE id = ?').get(profile);
    check(row, 'FlClash 当前订阅不存在，请在客户端重新选择。');
    const folder = safePath(base, 'scripts');
    if (row.script !== null) {
      check(/^\d+$/.test(row.script));
      const current = safePath(base, 'scripts/' + row.script + '.js');
      const old = existing(current);
      check(old && isManaged(old), '该订阅已绑定其他脚本，请在 FlClash 中检查或手动合并。');
      if (old === script) return false;
    }
    // VACUUM INTO includes committed WAL data. Do not copy a live SQLite main file.
    db.prepare('VACUUM INTO ?').run(file + '.routehud-backup-' + randomUUID());
    db.exec('BEGIN IMMEDIATE');
    const id = String(Date.now()) + '00000';
    const target = safePath(base, 'scripts/' + id + '.js');
    fs.mkdirSync(folder, { recursive: true });
    db.prepare('INSERT INTO scripts(id,label,last_update_time,url,"order") VALUES (?, ?, ?, NULL, 0)')
      .run(id, 'RouteHUD', Date.now());
    const result = db.prepare('UPDATE profiles SET script_id = ? WHERE id = ? AND CAST(script_id AS TEXT) IS ?')
      .run(id, profile, row.script);
    check(result.changes === 1, 'FlClash 订阅已变化，请重试。');
    fs.writeFileSync(target, script, { flag: 'wx' });
    created = target;
    db.exec('COMMIT');
    return true;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    if (created) fs.unlinkSync(created);
    throw error;
  } finally { db.close(); }
}

function installClash({ base, url, profile }, script) {
  const file = safePath(base, 'parsers.yaml');
  const before = existing(file);
  const text = before ?? 'parsers:\n';
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = lines.findIndex(line => /^parsers:\s*(?:\[\])?\s*$/.test(line));
  check(header >= 0 && lines.filter(line => /^parsers:/.test(line)).length === 1);
  const start = '  # RouteHUD begin ' + profile;
  const end = '  # RouteHUD end ' + profile;
  const code = script.trimEnd() + '\nmodule.exports.parse = async (raw, { yaml }) => yaml.stringify(main(yaml.parse(raw)));';
  const block = [start, '  - url: ' + JSON.stringify(url), '    code: |',
    ...code.split(/\r?\n/).map(line => '      ' + line), end];
  const previous = lines.indexOf(start);
  if (previous >= 0) {
    const last = lines.indexOf(end, previous);
    check(last > previous && lines[previous + 1] === block[1] && lines[previous + 2] === block[2] &&
      lines[previous + 3]?.startsWith('      // RouteHUD') &&
      lines.slice(previous + 3, last).every(l => l.startsWith('      ')));
    lines.splice(previous, last - previous + 1, ...block);
  } else {
    check(!lines.slice(header + 1).some(l => l.trim() && !l.trimStart().startsWith('#') && !l.startsWith('  ')),
      '预处理器格式不兼容，请在客户端手动合并。');
    lines[header] = 'parsers:';
    lines.splice(lines.length - (lines.at(-1) === '' ? 1 : 0), 0, ...block);
  }
  const after = (text.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join(nl);
  return commitFiles([{ file, before, after }]);
}

export function installOverride(plan, script) {
  check(isManaged(script), '请检查安装包中的 RouteHUD 覆写脚本。');
  if (plan.id === 'clash-for-windows') return installClash(plan, script);
  if (plan.id === 'flclash') return installFlClash(plan, script);
  if (plan.id === 'clash-verge-rev') return installVerge(plan, script);
  return installParty(plan, script);
}

const VERGE_EMPTY_SCRIPT = 'function main(config) {\n  return config;\n}\n';

function locateClientBase(root, id, home) {
  if (id === 'clash-for-windows') root = home;
  const client = clients.get(id);
  check(client && root, '该客户端暂不支持自动管理。');
  const found = client.dirs.filter(d => fs.existsSync(safePath(root, path.join(d, client.file))));
  check(found.length === 1, '未找到唯一的本机配置目录，请手动检查。');
  const base = safePath(root, found[0]);
  const file = safePath(base, client.file);
  return { id, base, file, client };
}

function partyHasRouteHud(profile, lines) {
  const prefix = profile.indent + '  ';
  const fields = profile.body.flatMap((line, i) => line.startsWith(prefix + 'override:') ? [i] : []);
  for (const offset of fields) {
    const lineIdx = profile.start + 1 + offset;
    const value = lines[lineIdx].slice(prefix.length + 'override:'.length).trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      if (inner && inner.split(',').some(v => { try { return identifier(v) === 'routehud'; } catch { return false; } })) return true;
    } else if (!value) {
      for (let next = lineIdx + 1; next < profile.end && lines[next].startsWith(prefix + '  - '); next++) {
        try { if (identifier(lines[next].slice(prefix.length + 4)) === 'routehud') return true; } catch {}
      }
    }
  }
  return false;
}

function inspectParty(base, file) {
  const raw = read(file);
  const index = indexYaml(raw, 'id', false);
  const boundProfiles = index.entries.filter(p => partyHasRouteHud(p, index.lines)).length;
  const catalog = safePath(base, 'override.yaml');
  const catalogRaw = existing(catalog);
  let hasCatalog = false;
  if (catalogRaw !== null) {
    const overrides = indexYaml(catalogRaw, 'id', false);
    hasCatalog = overrides.entries.some(e => e.id === 'routehud');
  }
  const scriptFile = safePath(base, 'override/routehud.js');
  const scriptRaw = existing(scriptFile);
  const hasScript = scriptRaw !== null && isManaged(scriptRaw);
  const bound = boundProfiles > 0 || hasCatalog || hasScript;
  const detail = boundProfiles > 0
    ? `已在 ${boundProfiles} 个订阅中绑定 RouteHUD 覆写`
    : (hasCatalog || hasScript ? '存在未绑定的 RouteHUD 覆写残留' : '未绑定 / 已还原');
  return { bound, detail };
}

function inspectVerge(base, file) {
  const raw = read(file);
  const index = indexYaml(raw, 'uid', false);
  let count = 0;
  for (const item of index.entries) {
    try {
      if (field(item, 'type') !== 'script') continue;
      const name = field(item, 'file');
      if (!/^[\w-]+\.js$/i.test(name)) continue;
      const target = safePath(base, path.join('profiles', name));
      const content = existing(target);
      if (content && isManaged(content)) count++;
    } catch {}
  }
  return {
    bound: count > 0,
    detail: count > 0 ? `已在 ${count} 个扩展脚本中写入 RouteHUD 覆写` : '未绑定 / 已还原',
  };
}

function inspectFlClash(base) {
  const { DatabaseSync } = require('node:sqlite');
  const file = safePath(base, 'database.sqlite');
  if (!fs.existsSync(file)) return { bound: false, detail: '未找到数据库' };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const scripts = db.prepare('SELECT CAST(id AS TEXT) AS id, label FROM scripts').all();
    const managedIds = new Set();
    for (const s of scripts) {
      if (!/^\d+$/.test(s.id)) continue;
      const scriptFile = safePath(base, 'scripts/' + s.id + '.js');
      const content = existing(scriptFile);
      if (content && isManaged(content)) managedIds.add(s.id);
    }
    const profiles = db.prepare('SELECT CAST(script_id AS TEXT) AS script FROM profiles WHERE script_id IS NOT NULL').all();
    const boundProfiles = profiles.filter(p => managedIds.has(p.script)).length;
    const bound = boundProfiles > 0 || managedIds.size > 0;
    const detail = boundProfiles > 0
      ? `已在 ${boundProfiles} 个订阅中绑定 RouteHUD 覆写`
      : (managedIds.size > 0 ? '存在未绑定的 RouteHUD 脚本' : '未绑定 / 已还原');
    return { bound, detail };
  } finally { db.close(); }
}

function inspectClash(base) {
  const file = safePath(base, 'parsers.yaml');
  const raw = existing(file);
  if (!raw) return { bound: false, detail: '未绑定 / 已还原' };
  const matches = raw.match(/^  # RouteHUD begin /gm);
  const count = matches ? matches.length : 0;
  return {
    bound: count > 0,
    detail: count > 0 ? `已在 ${count} 个订阅预处理器中写入 RouteHUD 覆写` : '未绑定 / 已还原',
  };
}

export function inspectOverrides(root, home) {
  const results = [];
  for (const c of installerClients(root, home)) {
    try {
      const { base, file } = locateClientBase(root, c.id, home);
      let info;
      if (c.id === 'clash-for-windows') info = inspectClash(base);
      else if (c.id === 'flclash') info = inspectFlClash(base);
      else if (c.id === 'clash-verge-rev') info = inspectVerge(base, file);
      else info = inspectParty(base, file);
      results.push({ id: c.id, name: c.name, ...info });
    } catch {
      results.push({ id: c.id, name: c.name, bound: false, detail: '无法读取配置状态' });
    }
  }
  return results;
}

export function planUninstall(root, id, home) {
  const { base, file } = locateClientBase(root, id, home);
  return { id, base, file };
}

function uninstallParty({ base, file }) {
  const changes = [];
  const raw = read(file);
  const index = indexYaml(raw, 'id', false);
  // 从后往前修改行，避免行号偏移
  for (const profile of [...index.entries].reverse()) {
    const prefix = profile.indent + '  ';
    const fields = profile.body.flatMap((line, i) => line.startsWith(prefix + 'override:') ? [i] : []);
    if (fields.length !== 1) continue;
    const lineIdx = profile.start + 1 + fields[0];
    const value = index.lines[lineIdx].slice(prefix.length + 'override:'.length).trim();
    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim();
      if (!inner) continue;
      const parts = inner.split(',').map(v => v.trim());
      const kept = parts.filter(v => { try { return identifier(v) !== 'routehud'; } catch { return true; } });
      if (kept.length !== parts.length) {
        index.lines[lineIdx] = prefix + 'override: [' + kept.join(', ') + ']';
      }
    } else if (!value) {
      let next = lineIdx + 1;
      const removeLines = [];
      let totalItems = 0;
      while (next < profile.end && index.lines[next].startsWith(prefix + '  - ')) {
        totalItems++;
        let id = null;
        try { id = identifier(index.lines[next].slice(prefix.length + 4)); } catch {}
        if (id === 'routehud') removeLines.push(next);
        next++;
      }
      if (removeLines.length > 0) {
        for (const idx of removeLines.reverse()) index.lines.splice(idx, 1);
        if (removeLines.length === totalItems) index.lines[lineIdx] = prefix + 'override: []';
      }
    }
  }
  changes.push({ file, before: raw, after: index.serialize() });

  const catalog = safePath(base, 'override.yaml');
  const previous = existing(catalog);
  if (previous !== null) {
    const overrides = indexYaml(previous, 'id', false);
    const item = overrides.entries.find(e => e.id === 'routehud');
    if (item) {
      check(field(item, 'name') === 'RouteHUD' && field(item, 'type') === 'local' &&
        field(item, 'ext') === 'js', '同名覆写非 RouteHUD 创建，已保留。');
      overrides.lines.splice(item.start, item.end - item.start);
      if (overrides.entries.length === 1) overrides.lines[overrides.header] = 'items: []';
      changes.push({ file: catalog, before: previous, after: overrides.serialize() });
    }
  }

  const scriptFile = safePath(base, 'override/routehud.js');
  const old = existing(scriptFile);
  if (old !== null) {
    check(isManaged(old), '同名脚本由其他程序管理，已保留。');
    changes.push({ file: scriptFile, before: old, after: null });
  }
  return commitFiles(changes);
}

function uninstallVerge({ base, file }) {
  const raw = read(file);
  const index = indexYaml(raw, 'uid', false);
  const changes = [];
  const seen = new Set();
  for (const item of index.entries) {
    try {
      if (field(item, 'type') !== 'script') continue;
      const name = field(item, 'file');
      if (!/^[\w-]+\.js$/i.test(name)) continue;
      const target = safePath(base, path.join('profiles', name));
      if (seen.has(target)) continue;
      seen.add(target);
      const before = existing(target);
      if (before && isManaged(before)) {
        changes.push({ file: target, before, after: VERGE_EMPTY_SCRIPT });
      }
    } catch {}
  }
  if (!changes.length) return false;
  return commitFiles(changes);
}

function uninstallFlClash({ base }) {
  const { DatabaseSync } = require('node:sqlite');
  const file = safePath(base, 'database.sqlite');
  check(fs.existsSync(file));
  const db = new DatabaseSync(file);
  const filesToDelete = [];
  try {
    const scripts = db.prepare('SELECT CAST(id AS TEXT) AS id FROM scripts').all();
    const managedIds = [];
    for (const s of scripts) {
      if (!/^\d+$/.test(s.id)) continue;
      const scriptFile = safePath(base, 'scripts/' + s.id + '.js');
      const content = existing(scriptFile);
      if (content && isManaged(content)) {
        managedIds.push(s.id);
        filesToDelete.push(scriptFile);
      }
    }
    if (!managedIds.length) return false;
    db.prepare('VACUUM INTO ?').run(file + '.routehud-backup-' + randomUUID());
    db.exec('BEGIN IMMEDIATE');
    const clearProfile = db.prepare('UPDATE profiles SET script_id = NULL WHERE CAST(script_id AS TEXT) = ?');
    const deleteScript = db.prepare('DELETE FROM scripts WHERE CAST(id AS TEXT) = ?');
    for (const id of managedIds) {
      clearProfile.run(id);
      deleteScript.run(id);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  } finally { db.close(); }
  for (const f of filesToDelete) {
    try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
  }
  return true;
}

function uninstallClash({ base }) {
  const file = safePath(base, 'parsers.yaml');
  const before = existing(file);
  if (before === null) return false;
  const nl = before.includes('\r\n') ? '\r\n' : '\n';
  const lines = before.replace(/^\uFEFF/, '').split(/\r?\n/);
  const header = lines.findIndex(line => /^parsers:\s*(?:\[\])?\s*$/.test(line));
  check(header >= 0);
  let removed = false;
  for (let i = 0; i < lines.length; i++) {
    const m = /^  # RouteHUD begin ([0-9a-f]+)$/.exec(lines[i]);
    if (!m) continue;
    const endMarker = '  # RouteHUD end ' + m[1];
    const last = lines.indexOf(endMarker, i + 1);
    check(last > i && lines[i + 3]?.startsWith('      // RouteHUD') &&
      lines.slice(i + 3, last).every(l => l.startsWith('      ')));
    lines.splice(i, last - i + 1);
    removed = true;
    i--;
  }
  if (!removed) return false;
  const hasEntries = lines.slice(header + 1).some(l => l.trim() && !l.trimStart().startsWith('#'));
  if (!hasEntries) lines[header] = 'parsers: []';
  const after = (before.startsWith('\uFEFF') ? '\uFEFF' : '') + lines.join(nl);
  return commitFiles([{ file, before, after }]);
}

export function uninstallOverride(plan) {
  if (plan.id === 'clash-for-windows') return uninstallClash(plan);
  if (plan.id === 'flclash') return uninstallFlClash(plan);
  if (plan.id === 'clash-verge-rev') return uninstallVerge(plan);
  return uninstallParty(plan);
}

export function createInstaller(root, readScript, running, home) {
  let task = null;
  let checking = false;
  const status = () => task && ({ id: task.id, action: task.action || 'bind', status: task.status, message: task.message });
  function fail(job, error) {
    job.status = 'error';
    job.message = error instanceof SetupError ? error.message
      : (job.action === 'unbind' ? '还原失败，请检查客户端配置文件和访问权限。' : '安装失败，请检查客户端版本、配置文件和访问权限。');
  }
  async function checkPending() {
    if (!task || task.status !== 'waiting' || checking) return;
    checking = true;
    const job = task;
    try {
      if (Date.now() >= job.expires) throw new SetupError('等待退出已超时，请重新操作。');
      let active;
      try {
        active = await running(job.id);
      } catch {
        job.message = '暂时无法确认客户端是否已退出，正在重试。可随时取消等待。';
        return;
      }
      if (job !== task) return;
      if (active) {
        job.message = job.action === 'unbind'
          ? '请从托盘正常退出 ' + clients.get(job.id).name + '，保持 RouteHUD 后台运行。退出后会自动解除绑定并还原配置，等待最多 10 分钟。'
          : '请从托盘正常退出 ' + clients.get(job.id).name + '，保持 RouteHUD 后台运行。退出后会自动绑定，等待最多 10 分钟。';
        return;
      }
      if (job.action === 'unbind') {
        const plan = planUninstall(root, job.id, home);
        check(plan.base === job.base, '客户端配置目录已变化，请重新确认。');
        const changed = uninstallOverride(plan);
        job.status = 'uninstalled';
        job.message = changed
          ? '已解除 RouteHUD 覆写绑定并恢复原配置（已自动备份）。重新打开客户端即可恢复原订阅分流。'
          : '未检测到 RouteHUD 覆写绑定，当前配置已是干净状态。';
        return;
      }
      const plan = planOverride(root, job.id, home);
      check(plan.profile === job.profile && plan.base === job.base, '当前订阅已变化，请重新确认。');
      const changed = installOverride(plan, readScript());
      job.status = 'installed';
      job.message = job.id === 'clash-for-windows'
        ? '已添加当前订阅的预处理器。请打开 Clash for Windows 并刷新该订阅，使用兼容的 mihomo 内核。'
        : (changed ? '已添加并绑定当前订阅。' : '当前订阅已绑定。') + '请打开客户端，等待面板验证。';
    } catch (error) {
      fail(job, error);
    } finally { checking = false; }
  }
  return {
    status,
    check: checkPending,
    async start(id) {
      if (task?.status === 'waiting') {
        check(task.id === id && task.action === 'bind', '请先取消正在等待的操作。');
        return status();
      }
      let plan;
      try {
        plan = planOverride(root, id, home);
      } catch (err) {
        if (!clients.has(id)) throw err;
        task = { id, action: 'bind' };
        fail(task, err);
        return status();
      }
      task = {
        id, action: 'bind', profile: plan.profile, base: plan.base, status: 'waiting', expires: Date.now() + 10 * 60_000,
        message: '正在确认客户端运行状态…',
      };
      await checkPending();
      return status();
    },
    async startUninstall(id) {
      if (task?.status === 'waiting') {
        check(task.id === id && task.action === 'unbind', '请先取消正在等待的操作。');
        return status();
      }
      let plan;
      try {
        plan = planUninstall(root, id, home);
      } catch (err) {
        if (!clients.has(id)) throw err;
        task = { id, action: 'unbind' };
        fail(task, err);
        return status();
      }
      task = {
        id, action: 'unbind', base: plan.base, status: 'waiting', expires: Date.now() + 10 * 60_000,
        message: '正在确认客户端运行状态…',
      };
      await checkPending();
      return status();
    },
    verify(id) {
      if (task && task.id === id && task.action === 'bind' && task.status === 'installed') {
        task.status = 'verified';
        task.message = '检测到 RouteHUD 兜底组和 8 个固定节点槽位。';
      }
    },
    cancel(id) {
      if (task && task.id === id && task.status === 'waiting') task = null;
      return status();
    },
  };
}

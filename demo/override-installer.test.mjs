import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { planOverride, installOverride, inspectOverrides, planUninstall, uninstallOverride, createInstaller } from './override-installer.mjs';

function fixture(t, dir) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'RouteHUD-bind-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, dir);
  fs.mkdirSync(base, { recursive: true });
  return { root, base, put: (name, data) => fs.writeFileSync(path.join(base, name), data),
    read: name => fs.readFileSync(path.join(base, name), 'utf8') };
}
const script = '// RouteHUD · mihomo 严格分流覆写\nfunction main(config) { return config; }\n';
const profile = 'items:\n  - id: old\n    override: []\n  - id: chosen\n    override:\n      - existing\n    locked: true\ncurrent: chosen\n';
for (const [name, dir] of [['sparkle','sparkle'], ['mihomo-party','mihomo-party'], ['mihomo-party','clash-party']]) {
  test(dir + ' appends a local override solely to the selected profile, preserving previous overrides', t => {
    const f = fixture(t, dir);
    f.put('profile.yaml',profile);
    f.put('override.yaml','items:\n  - id: existing\n    name: User\n    type: local\n    ext: yaml\n');
    const plan = planOverride(f.root, name);
    assert.equal(plan.profile,'chosen');
    installOverride(plan, script);
    const after = f.read('profile.yaml');
    assert.match(after,/id: old\n    override: \[\]/);
    assert.match(after,/      - existing\n      - routehud/);
    assert.equal(f.read('override/routehud.js'),script);
    assert.equal(f.read('override.yaml').match(/id: routehud/g).length,1);
    installOverride(planOverride(f.root,name),script);
    assert.equal(f.read('profile.yaml'),after);
    assert.ok(fs.readdirSync(f.base).some(s => s.startsWith('profile.yaml.routehud-backup-')));
  });
}

test('Clash Verge uses only the current profile script and refuses custom scripts or traversal',t=>{
  const f=fixture(t,'io.github.clash-verge-rev.clash-verge-rev');
  fs.mkdirSync(path.join(f.base,'profiles'));
  const yaml='current: R1\nitems:\n- uid: S1\n  type: script\n  file: S1.js\n- uid: R1\n  type: remote\n  option:\n    script: S1\n';
  f.put('profiles.yaml',yaml);
  f.put('profiles/S1.js','// default\nfunction main(config, profileName) { return config; }\n');
  installOverride(planOverride(f.root,'clash-verge-rev'),script);
  assert.equal(f.read('profiles/S1.js'),script);
  f.put('profiles/S1.js','function main(c) { c.test = true; return c; }');
  assert.throws(()=>installOverride(planOverride(f.root,'clash-verge-rev'),script));
  assert.match(f.read('profiles/S1.js'),/c.test/);
  f.put('profiles.yaml',yaml.replace('S1.js','../S1.js'));
  assert.throws(()=>installOverride(planOverride(f.root,'clash-verge-rev'),script));
});

test('FlClash keeps 18 digit IDs exact and binds once with a SQLite backup',t=>{
  const f=fixture(t,'com.follow/clash');
  f.put('shared_preferences.json',JSON.stringify({'flutter.config':'{"currentProfileId":123456789012345679}'}));
  const file=path.join(f.base,'database.sqlite');
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE profiles(id INTEGER PRIMARY KEY, script_id INTEGER); CREATE TABLE scripts(id INTEGER PRIMARY KEY, label TEXT, last_update_time INTEGER, url TEXT, "order" INTEGER); INSERT INTO profiles VALUES (123456789012345678,NULL),(123456789012345679,NULL)');
  db.close();
  for(let i=0;i<2;i++) installOverride(planOverride(f.root,'flclash'),script);
  const check=new DatabaseSync(file);
  assert.equal(check.prepare('SELECT count(*) AS n FROM scripts').get().n,1);
  assert.equal(check.prepare('SELECT script_id FROM profiles WHERE id=123456789012345678').get().script_id,null);
  const id=check.prepare('SELECT cast(script_id as text) AS id FROM profiles WHERE id=123456789012345679').get().id;
  check.close();
  assert.equal(f.read('scripts/'+id+'.js'),script);
  assert.ok(fs.readdirSync(f.base).some(s=>s.includes('routehud-backup')));
});

test('running clients wait for exit, cancellation and profile changes prevent writes',async t=>{
  const f=fixture(t,'sparkle');
  f.put('profile.yaml',profile);
  f.put('override.yaml','items: []\n');
  let running=true;
  const installer=createInstaller(f.root, () => script, async()=>running);
  assert.equal((await installer.start('sparkle')).status,'waiting');
  assert.equal(f.read('profile.yaml'),profile);
  installer.cancel('sparkle');
  running=false;
  await installer.check();
  assert.equal(f.read('profile.yaml'),profile);
  running=true;
  await installer.start('sparkle');
  f.put('profile.yaml',profile.replace('current: chosen','current: old'));
  running=false;
  await installer.check();
  assert.equal(installer.status().status,'error');
  assert.equal(f.read('override.yaml'),'items: []\n');
  assert.equal((await installer.start('sparkle')).status,'installed');
  assert.match(f.read('override.yaml'),/id: routehud/);
  assert.throws(()=>planOverride(f.root,'../sparkle'));
  assert.throws(()=>planOverride(f.root,'cockpit-tools'));
});

test('Clash for Windows only adds the active subscription parser, refuses an inactive index and keeps user parsers', t => {
  const f = fixture(t, '.config/clash');
  fs.mkdirSync(path.join(f.base, 'profiles'));
  const list = 'files:\n  - time: "001"\n    url: https://first.invalid/test\n  - time: "002"\n    url: https://second.invalid/test\nindex: 1\n';
  f.put('profiles/list.yml',list);
  f.put('cfw-settings.yaml','{}\n');
  f.put('parsers.yaml','parsers:\n  - reg: example\n    code: user-code\n');
  const plan = planOverride(f.root,'clash-for-windows', f.root);
  installOverride(plan,script);
  const result=f.read('parsers.yaml');
  assert.match(result,/second\.invalid/);
  assert.doesNotMatch(result,/first\.invalid/);
  assert.match(result,/module\.exports\.parse/);
  assert.match(result,/user-code/);
  assert.equal(installOverride(plan,script),false);
  f.put('profiles/list.yml',list.replace('index: 1','index: -1'));
  assert.throws(()=>planOverride(f.root,'clash-for-windows', f.root));
});

test('polling a ready controller without an outstanding install is a no-op', () => {
  const installer = createInstaller('', () => script, async () => false);
  installer.verify(undefined);
  assert.equal(installer.status(), null);
});

test('a failed process scan defers the install without touching files and retries safely', async t => {
  const f = fixture(t, 'sparkle');
  f.put('profile.yaml', profile);
  let scans = 0;
  const installer = createInstaller(f.root, () => script, async () => {
    if (++scans === 1) throw new Error('timeout');
    return false;
  });
  assert.equal((await installer.start('sparkle')).status, 'waiting');
  assert.equal(f.read('profile.yaml'), profile);
  assert.ok(!fs.existsSync(path.join(f.base, 'override.yaml')));
  await installer.check();
  assert.equal(installer.status().status, 'installed');
  installer.verify('flclash');
  assert.equal(installer.status().status, 'installed');
  installer.verify('sparkle');
  assert.equal(installer.status().status, 'verified');
});

test('inspectOverrides and uninstallOverride cleanly restore Sparkle/Party, Verge, FlClash, and CFW', async t => {
  // 1. Sparkle
  const sp = fixture(t, 'sparkle');
  sp.put('profile.yaml', profile);
  sp.put('override.yaml', 'items:\n  - id: existing\n    name: User\n    type: local\n    ext: yaml\n');
  installOverride(planOverride(sp.root, 'sparkle'), script);
  assert.equal(inspectOverrides(sp.root)[0].bound, true);
  assert.equal(uninstallOverride(planUninstall(sp.root, 'sparkle')), true);
  assert.equal(inspectOverrides(sp.root)[0].bound, false);
  assert.doesNotMatch(sp.read('profile.yaml'), /routehud/);
  assert.match(sp.read('profile.yaml'), /- existing/);
  assert.doesNotMatch(sp.read('override.yaml'), /id: routehud/);
  assert.match(sp.read('override.yaml'), /id: existing/);
  assert.equal(fs.existsSync(path.join(sp.base, 'override/routehud.js')), false);

  // 2. Clash Verge Rev
  const vg = fixture(t, 'io.github.clash-verge-rev.clash-verge-rev');
  fs.mkdirSync(path.join(vg.base, 'profiles'));
  vg.put('profiles.yaml', 'current: R1\nitems:\n- uid: S1\n  type: script\n  file: S1.js\n- uid: R1\n  type: remote\n  option:\n    script: S1\n');
  vg.put('profiles/S1.js', 'function main(config) { return config; }\n');
  installOverride(planOverride(vg.root, 'clash-verge-rev'), script);
  assert.equal(inspectOverrides(vg.root)[0].bound, true);
  assert.equal(uninstallOverride(planUninstall(vg.root, 'clash-verge-rev')), true);
  assert.equal(inspectOverrides(vg.root)[0].bound, false);
  assert.match(vg.read('profiles/S1.js'), /function main\(config\)/);
  assert.doesNotMatch(vg.read('profiles/S1.js'), /RouteHUD/);

  // 3. FlClash
  const fl = fixture(t, 'com.follow/clash');
  fl.put('shared_preferences.json', JSON.stringify({ 'flutter.config': '{"currentProfileId":123456789012345679}' }));
  const dbFile = path.join(fl.base, 'database.sqlite');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE profiles(id INTEGER PRIMARY KEY, script_id INTEGER); CREATE TABLE scripts(id INTEGER PRIMARY KEY, label TEXT, last_update_time INTEGER, url TEXT, "order" INTEGER); INSERT INTO profiles VALUES (123456789012345679,NULL)');
  db.close();
  installOverride(planOverride(fl.root, 'flclash'), script);
  assert.equal(inspectOverrides(fl.root)[0].bound, true);
  assert.equal(uninstallOverride(planUninstall(fl.root, 'flclash')), true);
  assert.equal(inspectOverrides(fl.root)[0].bound, false);
  const dbAfter = new DatabaseSync(dbFile);
  assert.equal(dbAfter.prepare('SELECT script_id FROM profiles WHERE id=123456789012345679').get().script_id, null);
  assert.equal(dbAfter.prepare('SELECT count(*) AS n FROM scripts').get().n, 0);
  dbAfter.close();

  // 4. Clash for Windows
  const cfw = fixture(t, '.config/clash');
  fs.mkdirSync(path.join(cfw.base, 'profiles'));
  cfw.put('profiles/list.yml', 'files:\n  - time: "001"\n    url: https://first.invalid/test\nindex: 0\n');
  cfw.put('cfw-settings.yaml', '{}\n');
  cfw.put('parsers.yaml', 'parsers:\n  - reg: example\n    code: user-code\n');
  installOverride(planOverride(cfw.root, 'clash-for-windows', cfw.root), script);
  assert.equal(inspectOverrides('', cfw.root)[0].bound, true);
  assert.equal(uninstallOverride(planUninstall('', 'clash-for-windows', cfw.root)), true);
  assert.equal(inspectOverrides('', cfw.root)[0].bound, false);
  assert.match(cfw.read('parsers.yaml'), /user-code/);
  assert.doesNotMatch(cfw.read('parsers.yaml'), /RouteHUD/);

  // 5. Waiting uninstall via createInstaller
  const waitDir = fixture(t, 'sparkle');
  waitDir.put('profile.yaml', profile);
  installOverride(planOverride(waitDir.root, 'sparkle'), script);
  let active = true;
  const inst = createInstaller(waitDir.root, () => script, async () => active);
  const s1 = await inst.startUninstall('sparkle');
  assert.equal(s1.status, 'waiting');
  assert.equal(s1.action, 'unbind');
  active = false;
  await inst.check();
  assert.equal(inst.status().status, 'uninstalled');
  assert.equal(inspectOverrides(waitDir.root)[0].bound, false);
});

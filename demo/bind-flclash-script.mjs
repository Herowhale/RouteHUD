// 安全绑定 RouteHUD 覆写脚本到 FlClash 当前订阅（无硬编码路径，适合开源通用）
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OVERRIDE_SRC = path.resolve(__dirname, '../mihomo-override/flclash-routelens.js');
const FLCLASH_DIR = path.join(process.env.APPDATA || '', 'com.follow', 'clash');
const DB_PATH = path.join(FLCLASH_DIR, 'database.sqlite');
const PREFS_PATH = path.join(FLCLASH_DIR, 'shared_preferences.json');
const SCRIPTS_DIR = path.join(FLCLASH_DIR, 'scripts');

function findFlClashExe() {
  try {
    const out = execSync(
      'powershell -NoProfile -Command "(Get-Process FlClash -ErrorAction SilentlyContinue | Select-Object -First 1).Path"',
      { encoding: 'utf8', windowsHide: true }
    ).trim();
    if (out && fs.existsSync(out)) return out;
  } catch {}
  const guesses = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'FlClash', 'FlClash.exe'),
    'C:\\Program Files\\FlClash\\FlClash.exe',
    'C:\\Program Files (x86)\\FlClash\\FlClash.exe',
  ];
  return guesses.find((p) => fs.existsSync(p)) || null;
}

const flclashExe = findFlClashExe();
if (!fs.existsSync(DB_PATH)) {
  console.error('未检测到 FlClash 数据库:', DB_PATH);
  process.exit(1);
}

console.log('[1/4] 暂时退出 FlClash（约 3 秒）...');
try { execSync('taskkill /IM FlClash.exe /F', { stdio: 'ignore' }); } catch {}
await new Promise((r) => setTimeout(r, 2500));

console.log('[2/4] 备份 FlClash 数据库...');
const ts = new Date().toISOString().replace(/[:.]/g, '-');
fs.copyFileSync(DB_PATH, path.join(FLCLASH_DIR, `database.backup-${ts}.sqlite`));

console.log('[3/4] 写入并绑定 RouteHUD 覆写脚本...');
const db = new DatabaseSync(DB_PATH);
let scripts = db.prepare('SELECT cast(id as text) id, label FROM scripts ORDER BY id DESC').all();
let targetScript = scripts.find((s) => s.label === 'RouteHUD');
if (!targetScript) {
  // 仅当已有脚本内容包含 RouteLens / RouteHUD 标记时才复用，绝不覆盖用户的其他脚本
  targetScript = scripts.find((s) => {
    const p = path.join(SCRIPTS_DIR, `${s.id}.js`);
    try {
      const head = fs.readFileSync(p, 'utf8').slice(0, 300);
      return head.includes('RouteLens') || head.includes('RouteHUD');
    } catch { return false; }
  });
}

if (!targetScript) {
  const newId = `${Date.now()}00000`;
  const now = Date.now();
  fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
  fs.copyFileSync(OVERRIDE_SRC, path.join(SCRIPTS_DIR, `${newId}.js`));
  db.exec(`INSERT INTO scripts (id, label, last_update_time, url, "order") VALUES (${newId}, 'RouteHUD', ${now}, NULL, 0);`);
  targetScript = { id: newId, label: 'RouteHUD' };
} else {
  // 同步更新脚本文件为最新版
  fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
  fs.copyFileSync(OVERRIDE_SRC, path.join(SCRIPTS_DIR, `${targetScript.id}.js`));
}

const prefs = JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8'));
const cfg = typeof prefs['flutter.config'] === 'string' ? JSON.parse(prefs['flutter.config']) : prefs['flutter.config'];
const curIdPrefix = String(cfg.currentProfileId || '').slice(0, 12);

const profiles = db.prepare('SELECT cast(id as text) id, label FROM profiles').all();
const activeProfile =
  profiles.find((p) => curIdPrefix && p.id.startsWith(curIdPrefix)) ||
  profiles[0];

if (!activeProfile) {
  console.error('未找到订阅配置。');
  process.exit(1);
}

db.exec(`UPDATE profiles SET script_id = ${targetScript.id} WHERE id = ${activeProfile.id};`);
db.close();
console.log(`      已绑定脚本「${targetScript.label}」到订阅「${activeProfile.label}」`);

console.log('[4/4] 重新启动 FlClash...');
if (flclashExe) {
  const child = spawn(flclashExe, [], { detached: true, stdio: 'ignore' });
  child.unref();
  console.log('      已重新启动:', flclashExe);
} else {
  console.log('      请手动重新打开 FlClash。');
}

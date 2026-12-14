// 开启仅监听回环地址的 FlClash 外部控制器，并轮换过短的现有密钥。
// 自动检测本机 FlClash.exe 安装路径（无硬编码，适合开源通用）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync, spawn } from 'node:child_process';

const FLCLASH_DIR = path.join(process.env.APPDATA || '', 'com.follow', 'clash');
const PREFS_PATH = path.join(FLCLASH_DIR, 'shared_preferences.json');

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
if (!fs.existsSync(PREFS_PATH)) {
  console.error('未检测到 FlClash 配置文件:', PREFS_PATH);
  process.exit(1);
}

console.log('[1/4] 备份 FlClash 配置...');
const ts = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = path.join(FLCLASH_DIR, `shared_preferences.backup-${ts}.json`);
fs.copyFileSync(PREFS_PATH, backupPath);
console.log('      已备份到:', backupPath);

console.log('[2/4] 暂时退出 FlClash（约 3 秒）...');
try { execSync('taskkill /IM FlClash.exe /F', { stdio: 'ignore', windowsHide: true }); } catch {}
await new Promise((r) => setTimeout(r, 2500));

console.log('[3/4] 写入 external-controller = 127.0.0.1:9090 并保留/生成随机密钥...');
// Preserve exact 64-bit profile IDs across the nested Flutter JSON round trip.
const parseConfig = text => JSON.parse(text, (key, value, context) =>
  typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
    ? JSON.rawJSON(context.source) : value);
const raw = parseConfig(fs.readFileSync(PREFS_PATH, 'utf8'));
const cfg = typeof raw['flutter.config'] === 'string' ? parseConfig(raw['flutter.config']) : raw['flutter.config'];

cfg.patchClashConfig = cfg.patchClashConfig || {};
cfg.patchClashConfig['external-controller'] = '127.0.0.1:9090';
const currentSecret = cfg.patchClashConfig['secret'];
if (typeof currentSecret !== 'string' || currentSecret.trim().length < 12) {
  cfg.patchClashConfig['secret'] = crypto.randomBytes(12).toString('hex');
}

const keys = new Set(cfg.patchClashConfig['general-override-keys'] || []);
keys.add('external-controller');
keys.add('secret');
cfg.patchClashConfig['general-override-keys'] = [...keys];

raw['flutter.config'] = typeof raw['flutter.config'] === 'string' ? JSON.stringify(cfg) : cfg;
fs.writeFileSync(PREFS_PATH, JSON.stringify(raw), 'utf8');
console.log('      写入完成！');

console.log('[4/4] 重新启动 FlClash...');
if (flclashExe) {
  const child = spawn(flclashExe, [], { detached: true, stdio: 'ignore' });
  child.unref();
  console.log('      已重新启动:', flclashExe);
} else {
  console.log('      请手动重新打开 FlClash。');
}

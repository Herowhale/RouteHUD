// CLI and dashboard share exact profile selection, backups and offline-only writes.
import fs from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { windowsProcesses } from './client-discovery.mjs';
import { clientRunning, createInstaller } from './override-installer.mjs';

const installer = createInstaller(process.env.APPDATA,
  () => fs.readFileSync(new URL('../mihomo-override/flclash-routelens.js', import.meta.url), 'utf8'),
  async id => clientRunning(id, await windowsProcesses()));

try {
  let task = await installer.start('flclash');
  if (task.status === 'waiting') console.log(task.message);
  while (task.status === 'waiting') {
    await sleep(2000);
    await installer.check();
    task = installer.status();
  }
  console.log(task.message);
  if (task.status !== 'installed') process.exitCode = 1;
} catch {
  console.error('无法识别 FlClash 当前订阅，请检查本机配置。');
  process.exitCode = 1;
}

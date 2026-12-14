// RouteHUD GitHub Release 自动检查更新与便携包热更新模块（零依赖）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const APP_VERSION = 'v0.5.1-preview';
export const REPO_OWNER = 'Herowhale';
export const REPO_NAME = 'RouteHUD';
export const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
export const RELEASES_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=5`;
const PORTABLE_ASSET = 'RouteHUD-windows-x64-portable.zip';
const CHECKSUM_ASSET = 'SHA256SUMS.txt';
const CACHE_TTL_MS = 15 * 60_000;

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export function parseVersion(tag) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/i.exec(String(tag || '').trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2] ?? 0),
    patch: Number(m[3] ?? 0),
    pre: m[4] ? m[4].toLowerCase() : '',
  };
}

// 返回 >0 表示 a > b，<0 表示 a < b，0 表示相等
export function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return String(a || '').localeCompare(String(b || ''));
  for (const key of ['major', 'minor', 'patch']) {
    if (va[key] !== vb[key]) return va[key] - vb[key];
  }
  if (!va.pre && !vb.pre) return 0;
  if (!va.pre) return 1;  // 正式版高于同号预发布版
  if (!vb.pre) return -1;
  const pa = va.pre.split('.');
  const pb = vb.pre.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = /^\d+$/.test(pa[i]) ? Number(pa[i]) : null;
    const nb = /^\d+$/.test(pb[i]) ? Number(pb[i]) : null;
    if (na !== null && nb !== null && na !== nb) return na - nb;
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function extractReleaseNotes(body) {
  const text = String(body || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '暂无更新说明，点击查看 GitHub Release 详情。';
  // 优先提取中文「### 本次更新」段落，保持面板提示紧凑清晰
  const zhMatch = /###\s*本次更新\s*\n+([\s\S]*?)(?:\n\*\*启用前请注意\*\*|\n##\s+English|\n##\s+|$)/i.exec(text);
  if (zhMatch && zhMatch[1].trim()) return zhMatch[1].trim();
  const lines = text.split('\n').slice(0, 18).join('\n').trim();
  return lines.length > 900 ? lines.slice(0, 900).trimEnd() + '…' : lines;
}

export function parseChecksumForAsset(text, assetName = PORTABLE_ASSET) {
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (m && path.basename(m[2].trim()) === assetName) return m[1].toLowerCase();
  }
  return null;
}

export function isAllowedDownloadUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function httpsGetBuffer(url, { timeout = 10000, headers = {}, redirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) return reject(new Error('不允许的更新下载地址'));
    const req = https.get(url, {
      timeout,
      headers: {
        'User-Agent': `RouteHUD/${APP_VERSION}`,
        Accept: 'application/vnd.github+json',
        ...headers,
      },
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('重定向次数过多'));
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(httpsGetBuffer(nextUrl, { timeout, headers, redirects: redirects - 1 }));
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`GitHub 请求失败 (HTTP ${res.statusCode})`));
      }
      const chunks = [];
      let total = 0;
      res.on('data', c => {
        total += c.length;
        if (total > 2 * 1024 * 1024) {
          req.destroy(new Error('响应体积过大'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('连接 GitHub 超时')));
  });
}

function downloadFileWithProgress(url, destPath, onProgress, redirects = 5) {
  return new Promise((resolve, reject) => {
    if (!isAllowedDownloadUrl(url)) return reject(new Error('不允许的更新下载地址'));
    const req = https.get(url, {
      timeout: 30000,
      headers: { 'User-Agent': `RouteHUD/${APP_VERSION}`, Accept: 'application/octet-stream' },
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('下载重定向次数过多'));
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(downloadFileWithProgress(nextUrl, destPath, onProgress, redirects - 1));
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`下载失败 (HTTP ${res.statusCode})`));
      }
      const total = Number(res.headers['content-length']) || 0;
      let downloaded = 0;
      const hash = createHash('sha256');
      const out = fs.createWriteStream(destPath);
      res.on('data', chunk => {
        downloaded += chunk.length;
        hash.update(chunk);
        if (onProgress) onProgress(downloaded, total);
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve({ bytes: downloaded, sha256: hash.digest('hex') })));
      out.on('error', err => { try { fs.unlinkSync(destPath); } catch {} reject(err); });
      res.on('error', err => { out.destroy(); try { fs.unlinkSync(destPath); } catch {} reject(err); });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('下载安装包超时')));
  });
}

export function selectLatestRelease(releases, currentVersion = APP_VERSION) {
  if (!Array.isArray(releases)) return null;
  const candidates = releases.filter(r => r && !r.draft && typeof r.tag_name === 'string');
  if (!candidates.length) return null;
  candidates.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
  const latest = candidates[0];
  const assets = Array.isArray(latest.assets) ? latest.assets : [];
  const portable = assets.find(a => a && a.name === PORTABLE_ASSET && isAllowedDownloadUrl(a.browser_download_url));
  const checksum = assets.find(a => a && a.name === CHECKSUM_ASSET && isAllowedDownloadUrl(a.browser_download_url));
  return {
    current_version: currentVersion,
    latest_version: latest.tag_name,
    has_update: compareVersions(latest.tag_name, currentVersion) > 0,
    release_name: latest.name || latest.tag_name,
    prerelease: !!latest.prerelease,
    published_at: latest.published_at || null,
    release_url: latest.html_url || `${REPO_URL}/releases`,
    repo_url: REPO_URL,
    notes: extractReleaseNotes(latest.body),
    asset_name: portable?.name || null,
    asset_url: portable?.browser_download_url || null,
    asset_size: portable?.size || 0,
    checksum_url: checksum?.browser_download_url || null,
  };
}

export function createUpdater({ installDir, currentVersion = APP_VERSION, onBeforeRestart } = {}) {
  const isGitRepo = !!(installDir && fs.existsSync(path.join(installDir, '.git')));
  let cache = null;
  let checkedAt = 0;
  let checkingPromise = null;
  let job = {
    state: 'idle', // idle | checking | downloading | verifying | extracting | applying | restarting | error
    progress: 0,
    downloaded: 0,
    total: 0,
    message: '',
    error: null,
  };

  function getStatus() {
    return {
      current_version: currentVersion,
      repo_url: REPO_URL,
      releases_url: `${REPO_URL}/releases`,
      is_git_repo: isGitRepo,
      can_auto_update: process.platform === 'win32' && !isGitRepo && !!installDir,
      checked_at: checkedAt || null,
      update: cache,
      job: { ...job },
    };
  }

  async function check(force = false) {
    if (!force && cache && Date.now() - checkedAt < CACHE_TTL_MS) return getStatus();
    if (checkingPromise) return checkingPromise;
    checkingPromise = (async () => {
      try {
        const buf = await httpsGetBuffer(RELEASES_API, { timeout: 8000 });
        const releases = JSON.parse(buf.toString('utf8'));
        const info = selectLatestRelease(releases, currentVersion);
        if (!info) throw new Error('未在 GitHub 上找到可用发布版本');
        cache = info;
        checkedAt = Date.now();
        if (job.state === 'error') {
          job = { state: 'idle', progress: 0, downloaded: 0, total: 0, message: '', error: null };
        }
        return getStatus();
      } catch (err) {
        const msg = err?.message || '检查更新失败';
        return { ...getStatus(), check_error: msg };
      } finally {
        checkingPromise = null;
      }
    })();
    return checkingPromise;
  }

  async function apply() {
    if (['downloading', 'verifying', 'extracting', 'applying', 'restarting'].includes(job.state)) {
      return getStatus();
    }
    if (process.platform !== 'win32') {
      throw new Error('自动更新仅支持 Windows 便携版');
    }
    if (isGitRepo) {
      throw new Error('当前为 Git 源码目录，请直接运行 git pull 更新，避免覆盖本地代码。');
    }
    if (!installDir || !fs.existsSync(path.join(installDir, 'demo', 'server.mjs'))) {
      throw new Error('无法定位 RouteHUD 安装目录，请前往 GitHub 手动下载便携包。');
    }

    job = { state: 'checking', progress: 0, downloaded: 0, total: 0, message: '正在获取最新版本信息…', error: null };
    const st = await check(true);
    const info = st.update;
    if (!info || !info.asset_url) {
      job = { state: 'error', progress: 0, downloaded: 0, total: 0, message: '', error: st.check_error || '未找到可下载的便携版安装包，请前往 GitHub 手动下载。' };
      return getStatus();
    }

    // 异步执行下载、校验、解压和启动替换助手，立即返回给前端轮询进度
    void (async () => {
      const workDir = path.join(os.tmpdir(), `RouteHUD-update-${randomUUID()}`);
      const zipPath = path.join(workDir, PORTABLE_ASSET);
      const extractDir = path.join(workDir, 'extracted');
      try {
        fs.mkdirSync(workDir, { recursive: true });
        let expectedSha = null;
        if (info.checksum_url) {
          job = { state: 'checking', progress: 2, downloaded: 0, total: info.asset_size || 0, message: '正在读取 SHA-256 校验文件…', error: null };
          try {
            const sumBuf = await httpsGetBuffer(info.checksum_url, { timeout: 8000 });
            expectedSha = parseChecksumForAsset(sumBuf.toString('utf8'), PORTABLE_ASSET);
          } catch {}
        }

        job = { state: 'downloading', progress: 5, downloaded: 0, total: info.asset_size || 0, message: `正在从 GitHub 下载 ${info.latest_version}…`, error: null };
        const dl = await downloadFileWithProgress(info.asset_url, zipPath, (downloaded, total) => {
          const denom = total || info.asset_size || 0;
          const pct = denom > 0 ? Math.min(82, 5 + Math.round((downloaded / denom) * 77)) : 40;
          job = {
            state: 'downloading',
            progress: pct,
            downloaded,
            total: denom,
            message: `正在下载 ${info.latest_version} (${(downloaded / 1048576).toFixed(1)}${denom ? ` / ${(denom / 1048576).toFixed(1)}` : ''} MB)…`,
            error: null,
          };
        });

        if (expectedSha) {
          job = { state: 'verifying', progress: 85, downloaded: dl.bytes, total: dl.bytes, message: '正在校验安装包 SHA-256 完整性…', error: null };
          if (dl.sha256.toLowerCase() !== expectedSha) {
            throw new Error('安装包 SHA-256 校验失败，已中止更新。请重试或前往 GitHub 手动下载。');
          }
        }

        job = { state: 'extracting', progress: 90, downloaded: dl.bytes, total: dl.bytes, message: '正在解压更新文件…', error: null };
        await execFileAsync(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:RH_ZIP -DestinationPath $env:RH_OUT -Force'],
          { windowsHide: true, timeout: 60000, env: { ...process.env, RH_ZIP: zipPath, RH_OUT: extractDir } }
        );

        const payloadDir = fs.existsSync(path.join(extractDir, 'RouteHUD', 'demo', 'server.mjs'))
          ? path.join(extractDir, 'RouteHUD')
          : (fs.existsSync(path.join(extractDir, 'demo', 'server.mjs')) ? extractDir : null);
        if (!payloadDir) {
          throw new Error('解压后的更新包结构不完整，已中止更新。');
        }

        job = { state: 'applying', progress: 96, downloaded: dl.bytes, total: dl.bytes, message: '正在应用更新并准备重启 RouteHUD…', error: null };
        const helperPath = path.join(workDir, 'apply-update.ps1');
        const helperScript = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$oldPid = [int]$env:RH_OLD_PID
$src = $env:RH_SRC
$dst = $env:RH_DST
$work = $env:RH_WORK

# 1. 等待旧后台退出
for ($i = 0; $i -lt 40; $i++) {
  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}

# 2. 停止本安装目录的悬浮胶囊进程，避免脚本文件被占用
$escapedDst = [regex]::Escape($dst)
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
  $_.CommandLine -match 'hud-capsule\.ps1' -and $_.CommandLine -match $escapedDst
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Milliseconds 300

# 3. 覆盖复制文件（若 runtime\node.exe 被短暂占用则跳过，其余脚本与页面全部更新）
Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object {
  $rel = $_.FullName.Substring($src.Length).TrimStart('\', '/')
  $target = Join-Path $dst $rel
  $parent = Split-Path $target -Parent
  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  for ($try = 0; $try -lt 5; $try++) {
    try {
      Copy-Item -LiteralPath $_.FullName -Destination $target -Force -ErrorAction Stop
      break
    } catch {
      Start-Sleep -Milliseconds 300
    }
  }
}

# 4. 启动新版本 RouteHUD
$nodeExe = Join-Path $dst 'runtime\node.exe'
if (-not (Test-Path -LiteralPath $nodeExe)) { $nodeExe = $env:RH_NODE }
$launcher = Join-Path $dst 'demo\launcher.mjs'
Start-Process -FilePath $nodeExe -ArgumentList @($launcher) -WorkingDirectory $dst -WindowStyle Hidden

# 5. 延迟清理临时目录
Start-Sleep -Seconds 3
Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
`;
        fs.writeFileSync(helperPath, helperScript, 'utf8');

        const child = spawn(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', helperPath],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: {
              ...process.env,
              RH_OLD_PID: String(process.pid),
              RH_SRC: payloadDir,
              RH_DST: installDir,
              RH_WORK: workDir,
              RH_NODE: process.execPath,
            },
          }
        );
        child.unref();

        job = { state: 'restarting', progress: 100, downloaded: dl.bytes, total: dl.bytes, message: `已更新至 ${info.latest_version}，正在重启 RouteHUD…`, error: null };
        setTimeout(() => {
          if (onBeforeRestart) onBeforeRestart();
          process.exit(0);
        }, 600);
      } catch (err) {
        try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
        job = {
          state: 'error',
          progress: 0,
          downloaded: 0,
          total: 0,
          message: '',
          error: err?.message || '自动更新失败，请前往 GitHub 手动下载最新版本。',
        };
      }
    })();

    return getStatus();
  }

  return { getStatus, check, apply };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_VERSION,
  REPO_URL,
  compareVersions,
  extractReleaseNotes,
  isAllowedDownloadUrl,
  parseChecksumForAsset,
  selectLatestRelease,
} from './updater.mjs';

test('compareVersions handles preview, patch, and stable releases accurately', () => {
  assert.ok(compareVersions('v0.5.1-preview', 'v0.5-preview') > 0);
  assert.ok(compareVersions('v0.5.0', 'v0.5.0-preview') > 0);
  assert.ok(compareVersions('v0.6-preview', 'v0.5.1-preview') > 0);
  assert.ok(compareVersions('v1.0.0', 'v0.9.9') > 0);
  assert.equal(compareVersions('v0.5.1-preview', '0.5.1-preview'), 0);
  assert.ok(compareVersions('v0.4-preview', 'v0.5-preview') < 0);
});

test('extractReleaseNotes prefers Chinese changelog section and trims cleanly', () => {
  const body = [
    '## Windows x64 便携版',
    '说明文字',
    '### 本次更新',
    '',
    '- 修复弹窗闪烁',
    '- 新增一键更新',
    '',
    '## English',
    '- English notes',
  ].join('\n');
  const notes = extractReleaseNotes(body);
  assert.match(notes, /修复弹窗闪烁/);
  assert.match(notes, /新增一键更新/);
  assert.doesNotMatch(notes, /English notes/);
});

test('parseChecksumForAsset extracts matching SHA-256 hash', () => {
  const hash = 'a'.repeat(64);
  const content = `${hash}  RouteHUD-windows-x64-portable.zip\n${'b'.repeat(64)} *other.zip\n`;
  assert.equal(parseChecksumForAsset(content), hash);
  assert.equal(parseChecksumForAsset(content, 'missing.zip'), null);
});

test('isAllowedDownloadUrl enforces HTTPS and GitHub release hosts', () => {
  assert.equal(isAllowedDownloadUrl('https://github.com/Herowhale/RouteHUD/releases/download/v0.6/RouteHUD-windows-x64-portable.zip'), true);
  assert.equal(isAllowedDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/123'), true);
  assert.equal(isAllowedDownloadUrl('http://github.com/Herowhale/RouteHUD'), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example.com/RouteHUD.zip'), false);
});

test('selectLatestRelease ignores drafts, picks highest version, and exposes portable asset & repo URL', () => {
  const releases = [
    {
      tag_name: 'v0.9.0',
      draft: true,
      body: 'draft',
      assets: [],
    },
    {
      tag_name: 'v0.5-preview',
      draft: false,
      prerelease: true,
      html_url: `${REPO_URL}/releases/tag/v0.5-preview`,
      body: '### 本次更新\n- 旧版本',
      assets: [],
    },
    {
      tag_name: 'v0.6-preview',
      name: 'RouteHUD v0.6-preview',
      draft: false,
      prerelease: true,
      html_url: `${REPO_URL}/releases/tag/v0.6-preview`,
      body: '### 本次更新\n- 自动更新功能',
      assets: [
        {
          name: 'RouteHUD-windows-x64-portable.zip',
          size: 33448432,
          browser_download_url: 'https://github.com/Herowhale/RouteHUD/releases/download/v0.6-preview/RouteHUD-windows-x64-portable.zip',
        },
        {
          name: 'SHA256SUMS.txt',
          size: 100,
          browser_download_url: 'https://github.com/Herowhale/RouteHUD/releases/download/v0.6-preview/SHA256SUMS.txt',
        },
      ],
    },
  ];
  const info = selectLatestRelease(releases, APP_VERSION);
  assert.equal(info.latest_version, 'v0.6-preview');
  assert.equal(info.has_update, true);
  assert.equal(info.repo_url, REPO_URL);
  assert.match(info.notes, /自动更新功能/);
  assert.match(info.asset_url, /RouteHUD-windows-x64-portable\.zip$/);
  assert.match(info.checksum_url, /SHA256SUMS\.txt$/);
});

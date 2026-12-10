// RouteLens 严格规则模式 - FlClash 覆写脚本 v2（自己点选版）
//
// 用法：
//   1. FlClash -> 工具 -> 覆写/脚本 -> 新建，粘贴本文件，在订阅的覆写里启用
//   2. FlClash 切到「规则」模式，TUN 保持开启
//   3. 打开 FlClash「代理」页，每个应用会出现一个「🎯 应用名」分组，点选即可：
//        ↩ RL-Default = 跟随兜底   DIRECT = 固定直连   某个节点 = 固定走这个 IP
//      「🧭 RL-Default」分组决定兜底：选代理组 = 默认走代理；选 DIRECT = 默认直连
//
// 这里只需要列出“想单独控制的应用”，走向全部在 FlClash 界面里点选，FlClash 会记住选择。
// 以后 RouteLens 面板会自动发现联网的应用，连这张表也不用写。

const APPS = [
  // 'bilibili.exe',
  // 'WeChat.exe',
  // '/^C:\\\\Program Files\\\\Tencent\\\\.*/',   // 以 / 开头结尾 = 安装路径正则，可覆盖辅助进程
];

// 兜底默认用的代理组；留空 = 订阅里的第一个代理组
const DEFAULT_GROUP = '';

const DEFAULT_NAME = '🧭 RL-Default';

function procRule(app, target) {
  if (app.startsWith('/') && app.endsWith('/')) return `PROCESS-PATH-REGEX,${app.slice(1, -1)},${target}`;
  if (/[\\/]/.test(app)) return `PROCESS-PATH,${app},${target}`;
  return `PROCESS-NAME,${app},${target}`;
}

function label(app) {
  if (app.startsWith('/') && app.endsWith('/')) {
    const parts = app.slice(1, -1).split(/\\+/).filter(s => s && !/[.*^$]/.test(s));
    return (parts.pop() || 'path') + '（目录）';
  }
  return app.split(/[\\/]/).pop();
}

function main(config) {
  const groups = config['proxy-groups'] || [];
  const nodes = (config.proxies || []).map(p => p.name);
  const defaultGroup = DEFAULT_GROUP || (groups[0] && groups[0].name) || 'DIRECT';

  groups.push({ name: DEFAULT_NAME, type: 'select', proxies: [defaultGroup, 'DIRECT'] });

  const appRules = [];
  const used = new Set();
  for (const app of APPS) {
    let name = `🎯 ${label(app)}`;
    while (used.has(name)) name += '′';
    used.add(name);
    // 第一项是新应用的默认值：跟随兜底
    groups.push({ name, type: 'select', proxies: [DEFAULT_NAME, 'DIRECT', ...nodes] });
    appRules.push(procRule(app, name));
  }
  config['proxy-groups'] = groups;

  config.rules = [
    // 局域网 / 本机：直连（路由器、NAS、打印机），不算泄漏
    'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
    'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
    'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
    'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
    'IP-CIDR,169.254.0.0/16,DIRECT,no-resolve',
    ...appRules,                 // 每个应用走自己的分组（在 FlClash 里点选）
    `MATCH,${DEFAULT_NAME}`,     // 兜底；订阅自带的规则全部丢弃
  ];
  return config;
}

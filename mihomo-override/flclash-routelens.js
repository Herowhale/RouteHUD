// RouteLens 面板配套 - FlClash 覆写脚本
//
// 用法：
//   1. FlClash -> 工具 -> 覆写/脚本 -> 新建，粘贴本脚本并保存
//   2. 在订阅配置的「覆写」里启用本脚本，FlClash 切到「规则」模式，TUN 保持开启
//   3. 打开 RouteLens 面板，所有联网应用会自动列出，直接下拉选直连/节点，无需再改本脚本

const RULE_SERVER = 'http://127.0.0.1:17080';
const SLOT_COUNT = 8;
const DEFAULT_GROUP = ''; // 留空 = 订阅里的第一个代理组

const DEFAULT_NAME = 'RL-Default';

function main(config) {
  const rawGroups = config['proxy-groups'] || [];
  // 先过滤 RouteHUD 保留组，防止重复应用时 RL-Default 成为首组导致自引用
  const groups = rawGroups.filter(
    g => g.name !== DEFAULT_NAME && !/^RL-Slot-\d+$/.test(g.name)
  );
  const nodes = (config.proxies || []).map(p => p.name);
  const defaultGroup = DEFAULT_GROUP || (groups[0] && groups[0].name) || 'DIRECT';

  // 1. 添加 RouteLens/RouteHUD 专用选择组：1 个默认兜底组 + N 个固定节点槽位组
  const defaultProxies = defaultGroup === 'DIRECT' ? ['DIRECT'] : [defaultGroup, 'DIRECT'];
  groups.push({
    name: DEFAULT_NAME,
    type: 'select',
    proxies: defaultProxies,
  });
  for (let i = 1; i <= SLOT_COUNT; i++) {
    groups.push({
      name: `RL-Slot-${i}`,
      type: 'select',
      proxies: [...nodes, 'REJECT'],
    });
  }
  config['proxy-groups'] = groups;

  // 2. 添加本地 HTTP 规则集（由 RouteLens 面板提供，支持热刷新，无需重载配置）
  const providers = config['rule-providers'] || {};
  providers['rl-direct'] = {
    type: 'http',
    behavior: 'classical',
    url: `${RULE_SERVER}/rules/direct.yaml`,
    path: './ruleset/rl-direct.yaml',
    interval: 86400,
  };
  for (let i = 1; i <= SLOT_COUNT; i++) {
    providers[`rl-slot-${i}`] = {
      type: 'http',
      behavior: 'classical',
      url: `${RULE_SERVER}/rules/slot-${i}.yaml`,
      path: `./ruleset/rl-slot-${i}.yaml`,
      interval: 86400,
    };
  }
  config['rule-providers'] = providers;

  // 3. 严格规则模式：丢弃订阅自带的按域名/IP 规则，只保留局域网直连 + RouteLens 规则 + 兜底
  const slotRules = [];
  for (let i = 1; i <= SLOT_COUNT; i++) {
    slotRules.push(`RULE-SET,rl-slot-${i},RL-Slot-${i}`);
  }

  config.rules = [
    // 局域网 / 本机直连（IPv4 + IPv6）
    'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
    'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
    'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
    'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
    'IP-CIDR,169.254.0.0/16,DIRECT,no-resolve',
    'IP-CIDR6,::1/128,DIRECT,no-resolve',
    'IP-CIDR6,fc00::/7,DIRECT,no-resolve',
    'IP-CIDR6,fe80::/10,DIRECT,no-resolve',
    // 固定节点槽位（优先级最高）
    ...slotRules,
    // 固定直连应用
    'RULE-SET,rl-direct,DIRECT',
    // 兜底（由面板在「默认走代理」和「默认直连」之间一键切换）
    `MATCH,${DEFAULT_NAME}`,
  ];

  return config;
}

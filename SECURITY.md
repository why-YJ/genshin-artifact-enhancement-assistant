# 安全与隐私说明

本项目是本地优先的数据处理工具：优化流程读取 GOOD v3 JSON，启动本地 HTTP 服务和无头 Edge 调用本地莫娜占卜铺 WASM，不读取游戏内存或账号凭据。只有在用户显式运行 `node src/cli.mjs equip --apply` 且本地 GGScanner 管理服务已启动时，才会通过 GGScanner 操作游戏界面提交精确装备指令。

## 数据边界

- 原始扫描文件应保存在仓库外的本地目录，或保存在已忽略的 `data/` 中，不要加入 Git 仓库；
- `outputs/`、`runtime/`、`data/` 以及个人配置 `config/teams.json`、`config/scan-supplements.json`、`config/local-paths.json` 已在 `.gitignore` 中排除；
- 写入报告前会按字段白名单清洗 GOOD 数据，并递归拒绝 `uid`、`token`、`cookie`、`account_id` 等敏感键；
- Edge 的用户数据、缓存和临时文件写入项目下 `runtime/`，不写入系统临时目录；
- 报告只包含角色、武器、圣遗物、评分和配置信息。

如果发现敏感字段可能进入报告或日志，请通过 GitHub 私密漏洞报告联系维护者，不要在公开 issue 中粘贴 UID、Cookie、Token 或完整账号导出。

## 范围外事项

- 本项目不提供账号登录或米游社授权；自动装备仅在用户显式运行 `equip --apply` 并启动 GGScanner 本地管理服务后执行；
- 项目不保证外部 CDN 脚本的可用性；莫娜前端初始化需要其页面引用的 Vue CDN 资源；
- 输出评分为莫娜默认目标函数下的相对比较指标，不构成游戏内伤害或账号价值保证。

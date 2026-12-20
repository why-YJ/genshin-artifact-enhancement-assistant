# Genshin Artifact Loadout Optimizer

[中文说明](#中文说明) | [English overview](#english-overview)

一个本地优先的原神圣遗物配装流水线：读取 GOOD v3 数据，调用本地莫娜占卜铺优化器计算候选方案，在指定队伍和角色组之间完成无冲突分配，并导出精确方案与可选的 GGScanner 装备请求。

本项目和 HoYoverse / miHoYo 无关联，也未获得其认可。

> **重要限制：辅助角色结果可能不准确。** 当前优化器使用莫娜默认输出目标函数，适合主 C / 输出向角色；盾辅、奶妈、充能辅助、精通辅助以及千岩/宗室/风套等功能位可能被错误按输出配置（例如盾辅钟离出现攻击头而非生命头）。使用前必须人工按角色定位复核，详见 [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)。

## 中文说明

### 功能

- **GOOD v3 校验与清洗**：验证角色、武器和圣遗物数据；默认拒绝 `partial` 扫描；按字段白名单输出，并递归拒绝 `uid`、`token`、`cookie` 等敏感键。
- **GOOD → Mona 转换**：完整转换部位、词条、主词条数值、套装映射，处理 GOOD 与 Mona 的命名差异。
- **本地 Mona 优化**：通过 Edge 无头模式加载用户自行安装的 Mona 静态前端，动态定位并调用 `OptimizeSingleWasm`，每名角色输出最多 100 套候选。
- **逐角色强制四件套**：可在个人配置中为角色指定强制四件套；当库存过紧时自动放宽主词条筛选以保留可行方案。
- **无冲突分配**：束搜索 + 排除已占用圣遗物的自适应重算 + 两两局部互换，尽量减少共享仓库下的效率损失。
- **报告与方案导出**：输出中文 Markdown、完整 JSON、精确 `loadouts.json`、Mona 导入文件和 GGScanner 装备请求。
- **自动装备桥接**：生成 GGScanner `/equip` 请求；用户启动 GGScanner 本地管理服务后，可显式提交精确装备任务。

### 工作流程

```mermaid
flowchart LR
  A[GOOD v3 JSON] --> B[校验与隐私清洗]
  B --> C[GOOD 到 Mona 转换]
  C --> D[本地 Mona WASM 优化]
  D --> E[无冲突分配与局部提升]
  E --> F[报告 / loadouts.json]
  E --> G[GGScanner equip 请求]
```

### 环境要求

- Node.js 22 或更高版本（仅使用内置模块，无需 `npm install`）。
- Microsoft Edge（用于无头模式加载本地 Mona 前端）。
- 单独安装的 Mona 静态前端与 WASM 构建，例如 MIT 许可的 [xenon2333/mona](https://github.com/xenon2333/mona)。
- 可选：单独安装的 [Anyrainel/GGScanner](https://github.com/Anyrainel/GGScanner) 用于 OCR 导出 GOOD v3，以及可选的自动装备请求提交。

本项目**不打包、不重新分发** GGScanner、Mona 或 mona-web 的源码或二进制文件。请按各自上游仓库的许可证与条款自行获取。

### 配置

个人配置均已被 `.gitignore` 排除，不会提交到仓库。

1. 复制路径配置模板：

```powershell
Copy-Item config\local-paths.example.json config\local-paths.json
```

编辑 `config/local-paths.json`，填入本机的 GGScanner 输出目录、映射文件、Mona 前端目录和可选的 Edge 路径：

```json
{
  "ggOutputDir": "../GGScanner/output",
  "ggData": "../GGScanner/data/genshin_scanner_data.json",
  "monaWebDir": "../mona-web",
  "edgePath": ""
}
```

也可以通过环境变量 `GGSCANNER_OUTPUT_DIR`、`GGSCANNER_DATA`、`MONA_WEB_DIR`、`EDGE_PATH` 或命令行参数指定。

2. 复制队伍配置模板并修改角色与强制套装：

```powershell
Copy-Item config\teams.example.json config\teams.json
```

```json
{
  "teams": [
    {
      "id": "team-1",
      "name": "Team 1",
      "characters": ["CharacterA", "CharacterB", "CharacterC", "CharacterD"]
    }
  ],
  "additionalCharacters": ["CharacterE"],
  "characterConstraints": {
    "CharacterA": { "set4": "EmblemOfSeveredFate" }
  }
}
```

- `teams` 中各组的角色共同参与无冲突分配。
- `additionalCharacters` 只计算独立最优，允许与其他角色共用圣遗物。
- `characterConstraints` 可写 GOOD key 或中文名，套装可写 GOOD 套装 key 或完整中文套装名。

3. 如果扫描结果遗漏了某个角色，可复制补充配置模板：

```powershell
Copy-Item config\scan-supplements.example.json config\scan-supplements.json
```

`scan-supplements.json` 可补齐角色等级、命座、天赋，并把已有或补充的武器分配给指定角色。

### 快速开始

```powershell
# 检查依赖与路径
node src/cli.mjs doctor

# 校验 GOOD v3 文件并测试莫娜转换
node src/cli.mjs verify-scan --scan <path/to/good_export.json>

# 运行优化并生成报告与方案文件
node src/cli.mjs optimize

# 仅检查装备请求，不修改游戏
node src/cli.mjs equip

# 在 GGScanner 本地管理服务启动后，真正提交自动装备任务
node src/cli.mjs equip --apply
```

默认输出到 `outputs/latest/`：

- `report.md`：中文配装报告
- `report.json`：完整结构化结果与候选
- `loadouts.json`：所有角色的精确五件套清单（区分 `disjoint` 与 `independent`）
- `ggscanner-equip-request.json`：无冲突角色的 GGScanner `/equip` 请求
- `mona-import.json`：可导入 Mona 的圣遗物数据
- `good-sanitized.json`：经过字段白名单清洗的 GOOD v3 数据

### 常用命令

```powershell
node src/cli.mjs optimize --characters "CharacterA,CharacterB"
node src/cli.mjs optimize --all --no-allocate
node src/cli.mjs optimize --no-extras --no-pairwise
node src/cli.mjs optimize --min-rarity 5 --min-level 16
node src/cli.mjs optimize --supplements <path/to/supplements.json>
node src/cli.mjs equip --request <path/to/equip-request.json> --port 8765
```

完整参数见 `node src/cli.mjs help`。

### 报告与无冲突分配

- **无冲突可用方案**：参与同一分配组的角色使用互不重复的圣遗物，可直接同时装备。
- **个人最优方案**：每名角色独立计算时的最高分，可能与其他人冲突；报告中以折叠区域展示。
- **个人最优效率**：`分配方案评分 / 该角色个人最优评分 × 100%`。
- **综合效率**：所有受分配角色个人最优效率的平均值。

分配策略依次为：Top 候选束搜索、排除已占用圣遗物后的自适应重算、局部两两互换。它是可复现的启发式优化，不声称在全部组合上证明数学全局最优。

### 保存方案与自动装备

- `loadouts.json` 是精确到具体圣遗物的方案文件，适合留档、比较或编写自己的装备脚本。
- `ggscanner-equip-request.json` 可直接提交给 GGScanner 的本地 `POST /equip` 接口。提交前需在 GGScanner GUI 的 Manager/管理页启动本地服务，并保持原神窗口可操作、没有弹窗；装备期间不要移动鼠标或键盘。
- `node src/cli.mjs equip` 只校验请求，不改游戏；只有显式传入 `--apply` 才会修改游戏内装备。
- 原神 5.7 起“快速装备 → 自定义方案”支持每名角色保存两套方案，但保存的是套装、主属性等条件，无法由外部接口直接写入精确五件圣遗物；精确方案请使用 `loadouts.json`。参考[5.7 更新说明](https://www.hoyolab.com/article/39384127)和[开发组座谈会](https://genshin.hoyoverse.com/en/news/detail/156641)。

### 隐私与安全

- 不要提交原始账号导出、UID、Cookie、Token、扫描截图、`outputs/`、`runtime/`、`data/` 或个人配置文件。
- 报告写入前会清洗 GOOD 数据并递归拒绝敏感键。
- Edge 的缓存、用户数据和临时文件写入项目的 `runtime/`。
- 自动装备是显式的账号操作：执行 `equip --apply` 前请确认装备请求与当前游戏状态一致。

详见 [SECURITY.md](SECURITY.md)。

### 项目结构

```text
.
├─ config/
│  ├─ teams.example.json
│  ├─ scan-supplements.example.json
│  └─ local-paths.example.json
├─ src/
│  ├─ cli.mjs              命令行入口
│  ├─ constants.mjs        套装/词条/主词条映射
│  ├─ good-data.mjs        GOOD 校验、清洗与补充
│  ├─ good-to-mona.mjs     GOOD → Mona 转换
│  ├─ localizer.mjs        GGScanner 中文映射
│  ├─ teams.mjs            队伍与强制套装任务
│  ├─ mona-browser.mjs     Edge 无头会话与 CDP
│  ├─ page-runtime.js      页面内 Mona WASM 桥接
│  ├─ allocator.mjs        无冲突分配与局部提升
│  ├─ report.mjs           报告生成
│  └─ equip-plan.mjs       方案导出与 GGScanner 装备提交
├─ tests/                  单元测试
├─ third_party/licenses/   第三方许可证全文
└─ runtime/ outputs/ data/ 本地运行目录（gitignore）
```

### 测试

```powershell
node --test tests/*.test.mjs
```

测试覆盖 GOOD 校验与隐私清洗、补充数据、GOOD → Mona 转换、强制套装、无冲突分配、局部提升、方案导出、装备请求和报告生成。

### 第三方项目与许可

- **本项目**：MIT License，见 [LICENSE](LICENSE)。
- **Mona / genshin_artifact**：MIT License，Copyright (c) 2021 wormtql。外部运行；`src/constants.mjs` 中的主词条数值和部分映射派生自其 `goodConverter.ts`，许可证全文见 [third_party/licenses/genshin_artifact-MIT.txt](third_party/licenses/genshin_artifact-MIT.txt)。
- **mona-web**：MIT License，Copyright (c) 2025 Xenon。作为可选外部前端运行，未随本仓库分发，许可证全文见 [third_party/licenses/mona-web-MIT.txt](third_party/licenses/mona-web-MIT.txt)。
- **GGScanner**：外部可选工具，未随本仓库分发。截至 2026-12-20，其上游仓库未声明许可证（GitHub API `license: null`），因此本项目不复制、不打包其代码或二进制；使用者需自行遵守上游仓库条款。核心优化也可直接接受任意兼容 GOOD v3 的导出文件。

完整说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## English overview

**Genshin Artifact Loadout Optimizer** is a local-first pipeline that validates GOOD v3 data, converts artifacts for the external Mona optimizer, computes per-character candidates and disjoint loadouts, and exports exact loadout files plus optional GGScanner equip requests.

- No third-party binaries or full source trees are bundled.
- DPS/output-oriented builds are the intended use case. Shield, healer, battery, and other utility supports can be optimized against the wrong objective and require manual review; see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
- Project code is MIT licensed.
- Mona / `genshin_artifact` and `mona-web` are MIT licensed external dependencies; required notices are included under `third_party/licenses/`.
- GGScanner is an optional external tool with no declared upstream license and is not redistributed here.
- User-specific configs, account exports, generated reports, browser profiles and runtime caches are ignored by Git.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [SECURITY.md](SECURITY.md) for details.

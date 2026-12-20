# 贡献指南

## 开发原则

1. 账号数据只留在本地：不要提交 UID、登录凭据、原始 GOOD 导出、扫描截图或 `outputs/`、`runtime/`。
2. 保持可复现：转换、分配和报告逻辑变更需要附带纯逻辑测试。
3. 工具输出要可核验：报告应区分“个人独立最优”和“队伍不重叠方案”，并明确算法与限制。
4. 不夸大：无冲突分配是启发式优化结果，不要声称在所有组合上证明全局最优。
5. 不隐藏限制：当前优化偏向输出目标，辅助/功能角色结果可能不准确；相关变更必须保留醒目提示。
6. 不复制第三方源码或资源：通过命令行、本地静态前端和 WASM 接口与 GGScanner/莫娜占卜铺互操作。

## 本地检查

```powershell
node --test tests/*.test.mjs
node src/cli.mjs doctor
node src/cli.mjs verify-scan
```

## 提交内容

- 修复问题时优先添加会失败的测试；
- 新增套装、角色或武器映射时同步更新 `src/constants.mjs` 与测试；
- 引入或修改第三方代码/数据时同步更新 `THIRD_PARTY_NOTICES.md` 和 `third_party/licenses/`；
- 修改报告格式时保持 UID/凭据过滤并更新 `tests/report.test.mjs`；
- 不在公开 CI 中读取真实账号数据；真实运行产物只保存在本地忽略目录。

# DataMarten 7.8 签名与发布交接单

- 日期：2026-12-06
- 目的：把本地已完成的产物交给 Harness release pipeline 做签名、自动更新和发布
- 状态：本地门禁已完成；等待签名证书与发布账号

## 输入产物

先跑：

```bash
pnpm datamarten:notices
pnpm datamarten:perf
pnpm datamarten:release-check
pnpm package:datamarten-desktop
```

产物：

| 产物 | 路径 |
|---|---|
| 插件包 | `dist/datamarten-harness-desktop/` |
| 发布 manifest | `dist/datamarten-release/release-manifest.json` |
| 第三方 NOTICE | `dist/datamarten-notices/THIRD_PARTY_NOTICES.md` |
| Flutter Web | `flutter/build/web/` |
| 安装器脚本 | `scripts/datamarten-desktop/install.mjs` |

`release-manifest.json` 已包含版本、Harness 版本、平台/架构、每个产物的
大小和 SHA-256。

## 本机实测前置条件

`pnpm package:desktop:win:x64:unsigned` 在本地曾失败于：

```text
pwsh: PowerShell 7 with Authenticode support must be available on PATH:
spawn pwsh ENOENT
```

处理并验证：

- 使用便携版 PowerShell 7.4.6（解压后把目录加入 PATH）通过 preflight；
- 即使 `--unsigned`，Harness Desktop 打包仍要求 PowerShell 7；
- 需要 `apps/desktop/.env.windows`（已按 `.env.windows.example` 创建本地测试
  配置，git 忽略）；
- 使用 Windows 自带 bsdtar（`C:\Windows\System32\tar.exe`），避免 GNU tar
  把 `D:\...` 当远程主机；
- 使用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 与
  `ELECTRON_CUSTOM_DIR=44.11.5`，Electron 缓存 SHA-256 校验一致；
- 修复了 `@datamarten/planner` 的 tsconfig 源码映射和三个测试的类型缺口。

结果：未签名 NSIS 安装器与 `win-unpacked` 已生成，打包内置 runtime smoke 通过；
独立 profile 启动未签名 Desktop 后，DataMarten 侧栏可进入，iframe 使用 adapter
随机端口与随机 token 正常加载。签名构建仍要求真实证书/时间戳配置。

## 流水线需要的凭据/配置

- Windows 代码签名证书（PFX 或证书存储）与密码；
- 时间戳服务 URL；
- 发布者名称（Publisher / CN）；
- 更新源地址与发布通道（stable/beta）；
- 发布账号或制品库凭据；
- macOS 若同期发布：Developer ID、notarization 账号。

这些都不进入仓库；由 CI secret 注入。

## 建议流水线步骤

1. 检出 `feature/loom-2.0` 并安装依赖；
2. 构建 adapter/skills/client 与 Flutter Web；
3. 跑 `datamarten:notices`；
4. 跑 `vitest` 全量测试；
5. 跑 `datamarten:perf` 与 `datamarten:release-check`；
6. 跑 `package:datamarten-desktop`；
7. 用 `release-manifest.json` 的 SHA-256 校验产物；
8. 签名 Electron 安装器/可执行文件并时间戳；
9. 上传安装器、manifest、NOTICE 到制品库；
10. 在干净机器/干净 profile 交互式安装（当前 assisted NSIS 静默安装返回 exit 2，
    需要发布流水线验证或改 NSIS 脚本）；
11. 跑 `datamarten-upgrade-smoke --profile <name>`；
12. 跑一次自然语言 smoke（Final Acceptance 场景）；
13. 发布更新源，保留上一版本用于回滚。

## 自动更新与回滚

- 更新源以 `release-manifest.json` 为元数据；
- 客户端只接受签名且 SHA-256 匹配的包；
- 保留上一稳定版本与 manifest；
- 失败时回滚到上一版本，不删除用户数据目录。

## 验收

- 签名校验通过；
- 安装后 DataMarten 出现在 Harness 侧栏；
- `upgrade-smoke` 通过；
- 一句话自然语言创建、应用、运行流程成功；
- 更新失败可回滚且数据目录不受影响。

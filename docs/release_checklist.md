# DataMarten 发布硬化检查

- 日期：2026-12-06
- 范围：旧 Phase 7.4–7.8
- 状态：7.4–7.8 本地门禁已落地；7.8 的签名安装包、自动更新与发布上传仍依赖
  Harness release pipeline。

## 7.4 许可与 NOTICE

```bash
pnpm datamarten:notices
```

- 从 adapter/skills/client 的生产依赖图收集（102 个包）；
- 跳过未安装的可选平台包；
- 生成 `dist/datamarten-notices/THIRD_PARTY_NOTICES.md` 和 `licenses/`；
- `package:datamarten-desktop` 自动把 `notices/` 打进插件包；
- 快照归档：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

检查结果：0 个包缺少许可元数据。

## 7.5 可观测与诊断

```bash
datamarten doctor [--json]
```

输出：

- DataMarten 版本；
- Node / 平台 / 架构；
- 数据目录；
- 任务数、流程数、运行数；
- 可用节点能力数。

adapter 启动时记录编辑器、API、bootstrap 地址；失败时记录 `editor was not
started` 原因。

## 7.6 Harness 升级后 smoke

```bash
node scripts/datamarten-upgrade-smoke.mjs --profile <name>
```

检查：

- adapter/skills/client manifest 与 bundle；
- workflow-authoring skill；
- Flutter Web build；
- `cordis.patch.yml` 三行 DataMarten 插件。

通过后再跑一次 D2 自然语言场景：

> 使用 DataMarten 工具创建任务，规划 script.run，应用并运行。

D2 已在一个独立打包 profile 中通过。

## 7.7 性能与资源

```bash
pnpm datamarten:perf
```

门禁覆盖内核侧可重复场景：

- 冷启动：注册节点 + 创建服务；
- 100 节点命令批次：validate + apply；
- 画布读模型：读取并序列化 100 节点；
- 长读内存：连续 200 次读取后的 heap 增长。

预算与 Windows 基线：

| 指标 | 预算 | 基线 |
|---|---|---|
| 冷启动 | ≤ 3000 ms | 9.9 ms |
| 100 节点 apply | ≤ 5000 ms | 27.4 ms |
| 100 节点读模型 | ≤ 1000 ms | 4.7 ms |
| 200 次读取 heap 增长 | ≤ 128 MB | 49.4 MB |

基线为 Windows 11 / Node 24 / 当前机器；数字只用于回归门禁，不作为对外
性能承诺。Flutter 画布 FPS 与 Electron 安装包冷启动仍需在真实 GPU/桌面环境
单独测。

## 7.8 发版流程

```bash
pnpm datamarten:release-check
```

本地发布门禁检查：

- 13 个 `@datamarten/*` 包版本一致（当前 2.0.0）；
- adapter/skills/client bundle、workflow-authoring skill、NOTICE、Flutter Web
  build 均存在；
- 生成 `dist/datamarten-release/release-manifest.json`，记录 Harness 版本、
  平台/架构、产物大小与 SHA-256，供签名流水线使用。

### 未签名 Desktop 产物（2026-12-06）

```bash
export PATH="/c/Windows/System32:$TEMP/pwsh7-portable:$PATH"
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_CUSTOM_DIR="44.11.5"
pnpm package:desktop:win:x64:unsigned
```

产物：

- `apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked/`
- `.../deepseek-harness-0.2.3-alpha.3-win-x64-unsigned.exe`（313 MB）
- `...exe.blockmap`

打包内置 smoke 通过：

- packaged runtime CLI 插件离线安装/卸载；
- Web 服务启动；
- Office skills 加载；
- DOCX/XLSX/PPTX → PDF、图片渲染、转换、重算。

Desktop 实机验证：

- 用独立 `--user-data-dir` 和 `--remote-debugging-port=9333` 启动
  `win-unpacked/DeepSeek Harness.exe`；
- 侧栏 DataMarten 可点击；
- iframe 指向 adapter 的随机 API/编辑器端口与随机 token；
- 任务列表与任务数据正常加载。

![未签名 Desktop](spikes/ui-desktop-unsigned.png)

安装器修复：profile 已有 DataMarten 插件行但缺 `editor.webRoot` 时，安装脚本会
追加 id-targeted 配置覆盖，不再误判为“已安装，跳过”。

NSIS 静默安装限制：用 PowerShell 传 `/S /D=<临时目录>` 返回 exit 2，未产生目录；
该 assisted 安装器的静默安装未验证通过。发布流水线需要做一次交互式安装/卸载
验证，或调整 NSIS 脚本显式支持静默安装。`win-unpacked` 已独立验证。

环境处理：

- 使用 Windows 自带 bsdtar（`C:\Windows\System32\tar.exe`），避免 GNU tar
  把 `D:\...` 当远程主机；
- 使用便携 PowerShell 7.4.6 通过 Authenticode preflight；
- 使用 npmmirror 下载 Electron 44.11.5（SHA-256 校验一致）。

仍缺：真实签名证书、签名校验、自动更新发布。

已具备：

- `package:datamarten-desktop` 生成插件包与 manifest；
- `install.mjs` 安装到 Harness profile；
- `datamarten:upgrade-smoke` 安装后自检；
- `datamarten:perf` 内核性能门禁；
- 随机端口/随机令牌/bootstrap 握手（D1）。

未具备（需要证书与发布账号，属于 Harness release pipeline）：

- Electron 安装器签名；
- 自动更新与回滚；
- 自动生成 release notes 并上传发布渠道；
- 本机没有系统 `pwsh` 7，需使用便携版；Electron 44.11.5 二进制需首次下载。

签名与发布所需输入、步骤和回滚要求见
[release_handoff.md](release_handoff.md)。

## 最近一次本地验证（2026-12-06）

- `datamarten-upgrade-smoke --profile web`：通过，adapter/skills/client、
  skill、Web build、patch 三行齐全；
- `datamarten:release-check`：2.0.0，6 个产物，0 失败；
- `datamarten:perf`：冷启动 8.5 ms、100 节点 apply 32.6 ms、读模型 5.2 ms、
  heap 增长 6 MB，全部在预算内；
- 全量测试：293 passed。

# DataMarten 第三方许可与分发边界

- 日期：2026-12-04
- 状态：WP6.7 方案；WP7.4 已生成 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

## 当前依赖（Office/PDF）

| 组件 | 版本 | 许可 | 使用方式 |
|---|---|---|---|
| ExcelJS | 4.4.0 | MIT | `office.excel_read` / `office.excel_write` |
| pdfjs-dist | 6.3.289 | Apache-2.0 | `pdf.extract_text`，仅文本提取 |
| DeepSeek Harness | dsh-v0.2.3-alpha.3 | MIT | 上游 vendored 代码 |
| DataMarten 自有代码 | 2.0.0 | MIT（拟） | 本仓库 |

- MIT：保留版权与许可声明。
- Apache-2.0：随分发提供 LICENSE 文本；pdfjs-dist 未附带 NOTICE 文件，因此无额外
  NOTICE 内容；若升级后出现 NOTICE，必须一并保留。
- 不修改 pdfjs-dist 源码；以 npm 依赖形式分发。

## MPL 组件

- 当前内核与 Office/PDF 节点**不包含 MPL 代码**。
- 若后续引入 LibreOfficeKit / 其他 MPL 组件：
  - 采用动态链接或独立进程方式，不把 MPL 代码静态混入专有二进制；
  - 随分发提供 MPL 许可文本与对应源码获取方式；
  - 修改过的 MPL 文件必须以 MPL 发布；
  - 在 NOTICE 中列明组件、版本、源码地址。
- 在完成许可审查前，不把 MPL 组件打进默认安装包。

## 分发检查清单

1. 生成依赖清单（生产依赖，含传递依赖）；
2. 收集每个组件的 LICENSE，MIT/Apache-2.0/MPL 分类；
3. 生成 `THIRD_PARTY_NOTICES`（WP7.4）；
4. 确认没有未声明的 copyleft 静态链接；
5. 对 MPL 组件单独记录源码获取方式；
6. 发版前跑许可扫描并归档结果。

## 生成 NOTICE

```bash
pnpm datamarten:notices
```

- 从 adapter/skills/client 的生产依赖图收集；
- 跳过未安装的可选平台包；
- 输出 `dist/datamarten-notices/THIRD_PARTY_NOTICES.md` 与 `licenses/`；
- `package:datamarten-desktop` 会把 `notices/` 打进插件包。

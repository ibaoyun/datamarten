# DataMarten 节点升级机制

## 两级版本

- **任务文档版本** `Task.schemaVersion`：当前为 `3`。用于标记任务文档已完成发布前基线归一化。
- **节点能力版本** `NodeType.version` / **节点实例版本** `NodeInstance.version`：
  - `NodeType` 是节点面板中可选择的能力定义；
  - `NodeInstance` 是流程中的具体节点，记录它创建或升级时对应的能力版本；
  - 新建节点自动写入当前 `NodeType.version`。

## 什么时候必须升级版本

必须递增能力版本并添加迁移步骤：

- 输入、输出、属性参数发生改名、删除、移动、类型/语义变化；
- `typeKey` 重命名、能力下线/替换；
- 旧节点数据需要转换后才能被新执行器正确使用。

不需要递增版本：

- 仅调整标题、说明、示例文案；
- 兼容性新增可选参数且旧节点无需转换（加载时会自动补齐缺失字段默认值）。

## 编写迁移

核心协议位于 `@datamarten/core` 的 `node_upgrade.ts`，内置节点迁移注册在 `packages/builtin/src/node_upgrades.ts`。

```ts
const upgrades = new NodeUpgradeRegistry()
upgrades.register({
  typeKey: 'ffmpeg.transcode',
  latestVersion: 2,
  steps: [
    {
      from: 1,
      to: 2,
      description: 'outputFile → path + filename',
      migrate: (node) => {
        // 直接修改传入的 node；失败时引擎会保留原节点
        // 可通过返回 refRenames 通知引擎重写下游 #nodeId/field 引用
        return { refRenames: [{ from: 'oldField', to: 'newField' }] }
      },
    },
  ],
})
```

约束：

- 步骤必须从 `1` 开始连续递增：`1→2`、`2→3`……
- 最后一步的 `to` 必须等于能力当前 `version`；
- 迁移失败时保留原节点，记录 `migration-failed` 警告并阻止该节点运行；
- 迁移函数可以抛出异常；引擎不会应用半成品节点；
- 使用 core 提供的 `findParamChild` / `renameParamChild` / `removeParamChild` 操作参数树，保留 `value`、`ref` 和子参数；
- 输出字段改名必须通过 `refRenames` 返回值声明，引擎会统一改写工作流内所有节点中的 `$nodeId/oldPath` 引用。

## 加载流程

`WorkflowService.load()` 中的顺序：

1. 解析任务文档；
2. 任务文档版本 < 3 时执行一次基线归一化，设置 `schemaVersion = 3`，节点版本设为基线 `1`；
3. 对每个节点执行版本升级链：
   - `node.version < capability.version`：按步骤升级；
   - `node.version > capability.version`：记录 `version-too-new`；
   - 缺失迁移步骤：记录 `migration-missing`；
   - 已删除节点：按 retired 规则移除并清理连线/引用；
4. 补齐能力中新增字段的默认值；
5. 校验已迁移节点；
6. 有变化时任务锁内自动写回磁盘。

迁移警告：

- 通过 `TaskView.migrationWarnings` 返回；
- 编辑器工具栏会显示黄色警告按钮；
- 有警告的工作流/节点会阻止运行，错误码 `node-upgrade-required`。

## 自定义组件

组件节点 `component.<id>` 同样使用节点版本：

- 组件元数据中的 `version` 即节点能力版本，默认 `1`；
- 组件的破坏性字段变更需要递增 `version`，并在元数据中提供 `migrations` 声明：

```json
{
  "version": 2,
  "migrations": [
    {
      "from": 1,
      "to": 2,
      "renameInputs": { "oldName": "name" },
      "removeInputs": ["legacy"],
      "renameOutputs": { "oldText": "text" }
    }
  ]
}
```

- 仅新增可选字段时可以直接依赖加载时的字段补齐；
- AI 组件管理工具 `dm_chat_create_component` / `dm_chat_update_component` 已支持 `version` 和 `migrations` 参数。

## 启动校验

适配层会把 `createBuiltinNodeUpgrades()` 传入 `WorkflowService`。`WorkflowService` 构造时会调用 `NodeUpgradeRegistry.validate(capabilities)`，校验：

- 能力版本 > 1 时必须有升级定义；
- 升级定义 `latestVersion` 与能力 `version` 一致；
- 迁移步骤连续且合法。

测试中可直接使用：

```ts
expect(createBuiltinNodeUpgrades().validate(registry)).toEqual([])
```

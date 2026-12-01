# opencode-rewind-v2

不依赖 Git 的检查点 / 回滚插件，用于 **OpenCode V2**。

每次你提交一条普通提示词前，插件会把当前项目完整快照一份；之后任何时候都可以通过
`/rewind` 把项目文件恢复到某个检查点。适合"AI 改坏了、我还没 commit"的场景。

> 为什么单独做一个：社区里的 `@nameused/opencode-rewind` 用的是 V1 插件 API
> （`@opencode-ai/plugin`），在 OpenCode 2.x 上不会加载。这个版本按 V2 插件 API
> （`@opencode/plugin`，`Plugin.define` + `setup(ctx)`）重写，行为保持一致。

## 功能

| 能力 | 说明 |
| --- | --- |
| 自动检查点 | 每条普通提示词提交前自动快照整个项目（`/` 命令不触发） |
| `/rewind` 命令 | 列出检查点 → 交互式选择 → 恢复 |
| `rewind_list` 工具 | 让模型列出最近检查点 |
| `rewind_restore` 工具 | 恢复到指定编号 |
| 后悔药 | 每次恢复前自动再拍一个 `pre-restore` 快照 |
| 不依赖 Git | 纯文件拷贝，非 Git 目录也能用 |

## 安装

### 方式一：项目内（最简单）

把仓库放进项目的 `.opencode/plugins/` 下，无需改配置，OpenCode 会自动加载：

```text
<project>/
└── .opencode/
    └── plugins/
        └── rewind/
            ├── package.json
            └── src/index.ts
```

复制后重载配置（或在 TUI 里 `/reload`），输入 `/` 应该能看到 `rewind` 命令。

### 方式二：全局（所有项目可用）

```text
~/.config/opencode/plugins/rewind/
```

或在 `~/.config/opencode/opencode.json(c)` 里显式声明：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./plugins/rewind"]
}
```

### 方式三：作为 npm 包

发布到 npm 后：

```jsonc
{
  "plugins": ["opencode-rewind-v2"]
}
```

## 使用

```text
/rewind                  # 交互式：列出检查点 → 选择 → 恢复

# 或者直接对模型说：
列出检查点
恢复到第 2 个检查点
```

每个检查点代表**提交那条提示词之前的项目状态**，所以恢复它等于撤销那一轮以及之后的所有文件改动。

## 数据存放

```text
<project>/.opencode/rewind/
├── history.json                 # 检查点索引
└── snapshots/<id>/              # 每个检查点的完整文件快照
```

删掉 `.opencode/rewind/` 目录即可清空所有历史。

## 限制

- **只覆盖项目目录**：桌面、其他磁盘、系统设置不在快照范围内
- **只回滚文件**：对话历史不跟着回退（对话回试用 OpenCode 自带的 `/undo`）
- 跳过 `.git` `node_modules` `.opencode` `dist` `build` `.next` `coverage` `tmp` `logs` 等目录
- 单个文件超过 50 MB 不备份
- 项目文件数超过 5000 时跳过本次快照（只在历史里记一条说明，避免拖慢编辑器）
- 最多保留最近 20 个检查点，超出自动删除最旧的
- 恢复会删除"该检查点之后新建的文件"，这是预期行为，请确认后再执行

## 安全提示

- 恢复前会自动生成 `pre-restore-*` 快照，误操作还能再退回
- 快照包含项目文件的完整副本，**可能含敏感内容**，不要提交到公开仓库
- 大项目建议先手动 `/checkpoint`（如需，可自行扩展）或控制快照频率

## 开发

插件是单文件 TypeScript，无构建步骤：

```text
src/index.ts
```

依赖 OpenCode 提供的 `@opencode/plugin` 运行时。修改后在项目里重载配置即可生效。

## License

MIT

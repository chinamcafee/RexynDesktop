# Rexyn 供应商配置持久化与数据根

## 背景

RexynDesktop 的「设置 → 模型设置」允许用户创建自定义供应商，并填写 OpenAI/Anthropic 兼容端点、API Key 与模型。此前开发实例把数据根指向临时目录，重新编译或重新拉起时换用新的临时目录，用户会误以为供应商配置随重编译丢失。实际上供应商配置由 Provider Settings 写入个人配置文件，重编译只替换应用产物，不应触碰用户数据。

## 数据根解析

Rexyn 数据根是所有用户级配置、凭据、日志、任务索引和工作区的父目录。优先级：

1. `REXYN_HOME`：显式数据根，直接使用该目录，不再拼接 `.RexynDesktop`。
2. `ZCODE_DESKTOP_HOME_DIR/.RexynDesktop`：独立 Dev/测试实例的数据根。
3. `{dataBaseDir}/.RexynDesktop`：用户配置了「数据存储路径」时跟随该根目录。
4. `{HOME}/.RexynDesktop`：默认数据根。

`REXYN_HOME` 必须是持久目录，不能指向构建输出目录、仓库内路径或会被清理的临时目录。需要干净 profile 时，应使用一个新的空目录，而不是每次启动创建一次性临时目录。显式设置 `REXYN_HOME` 时，设置页的「数据存储路径」不再决定 App 数据根。

## 供应商配置文件

个人供应商配置的唯一持久化文件：

```text
<REXYN_HOME 或数据根>/v2/provider_config.json
```

- 文件由 `@zcode/provider-node` 的 `NodePersonalProviderConfigRepository` 以私有权限原子写入。
- 创建、编辑、删除、排序供应商和模型都经过同一 Provider Settings 写入口。
- 文件是重启和重编译后的唯一事实源；应用启动时从该文件加载，不依赖构建产物或内存快照。
- 文件包含 API Key 等敏感信息，权限为 0600，路径不得提交到仓库或写入日志。

## 验收场景

1. 在模型设置中创建自定义供应商并保存端点/模型。
2. `provider_config.json` 出现对应 `providerId`、`providerName` 与配置。
3. 退出并重新启动同一数据根的 RexynDesktop，供应商仍出现在模型设置中。
4. 重新编译应用产物但不删除数据根，再次启动后供应商仍存在。
5. 切换 `REXYN_HOME` 指向新的空目录后，模型设置为空，证明 profile 隔离生效。

## 非目标

- 不迁移历史临时目录中的供应商配置。
- 不改变 `provider_config.json` 的 schema。
- 不提供供应商配置的云同步；多设备同步属于 RexynOps 数据同步能力的范围。
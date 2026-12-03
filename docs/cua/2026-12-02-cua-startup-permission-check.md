# CUA 启动期系统权限自检 Spec

- 日期：2026-12-02
- 状态：已实施
- 关联：[`2026-08-25-cua-request-access-onboarding-spec.md`](./2026-08-25-cua-request-access-onboarding-spec.md)

## 0. 先厘清权限主体

本仓库有两条 Computer Use 路径，**TCC 主体不同，不能互相代表**：

电脑控制是 **RexynDesktop 的内置能力**，对外只有一个主体：**RexynDesktop-CUA**。

| 层 | 实现 | 说明 |
| --- | --- | --- |
| 引擎 | `@rexynops/cua` + `vendor/cua-driver` | `REXYN_CUA_MODE` 默认 `driver`，Rexyn 的部署/接管云/验证码都走它 |
| 授权主体 | `/Applications/CuaDriverLocal.app`（显示名 **RexynDesktop-CUA**、Rexyn 图标、ad-hoc 签名） | bundle 目录名保留上游 local 变体，是为了复用其稳定 TCC 身份；用户在系统设置里只看到 RexynDesktop-CUA |
| 设置入口 | `设置 → 基础设置 → 电脑控制` | 只有一组权限行；不再出现"两套独立授权"的边界 |

仓库里的 `packages/zcode-cua` 是开源占位包，不参与 Rexyn 的实际桌面操作，也不出现在设置页的权限区。
启动自检与设置页都读 **RexynDesktop-CUA 自己的真值**（`permissions status` + `check_permissions`
的 pending 判定），否则会出现"设置页说已授权、实际桌面操作仍被 TCC 拦住"的假阴性。

## 1. 第一性原理

1. **能力缺口必须在撞墙之前暴露。** 用户第一次触发电脑控制（接管云控制台、过验证码、点审批）时才
   发现没授权，代价是任务中断、验证码过期、上下文丢失。权限是**应用级事实**，不是某次任务的事实。
2. **启动不能变成审批墙。** 自检必须是非模态、可拒绝、可稍后处理的；它提供事实与入口，不阻断主界面。
3. **拒绝不是终点，路径必须可再次到达。** 用户拒绝后，界面必须明确告诉他去哪恢复
   （`设置 → 基础设置 → 电脑控制`），并且这个入口要能一键直达。
4. **不重复打扰，也不漏报。** 同一个权限缺口在短周期内只弹一次大卡；缺口变化或超过提醒周期后重新提示。
5. **单一真值。** 启动卡与设置页读同一份 driver 状态；不在渲染层缓存"已授权"结论。
6. **不误报。** `available: false` 不等于缺权：driver 未安装单独成态；超时/无法可靠读取一律静默。

## 2. 行为对比

```text
旧（仅设置页 / 仅任务内 request_access 引导）:
  启动 ──────────────────────────────────────────────> 主界面可用
                                                          │
        用户第一次让 Agent 操作桌面 ──> 工具失败 ──> 权限确认框 ──> 系统设置
        （此时任务已中断，验证码/弹窗可能已过期）

新（启动自检 + 拒绝后保留路径）:
  启动 ──> 首帧渲染 ──(1.2s)──> cua-driver permissions status --json
                                   ├─ 双项 granted ──> 完全静默
                                   ├─ driver 未安装 ──> 卡片：运行时未安装 + 设置入口
                                   ├─ 超时/无法确认 ──> 静默
                                   └─ 某项 false ──> 非模态引导卡（右下角）
                                          ├─ [去授权] ──> cua-driver permissions grant
                                          │                 └─> 每 2s 轮询真值（最多 60s）
                                          │                       ├─ 已授权 ──> 静默 + 成功提示
                                          │                       └─ 仍缺失 ──> 卡片内提示路径
                                          └─ [稍后] ──> 收起为一行胶囊 + 一次性提示完整设置路径
                                                             └─ 胶囊[去设置] ──> 直达「电脑控制」分区
```

## 3. 状态机

| 状态            | 进入条件                                                       | UI                          | 退出                          |
| --------------- | -------------------------------------------------------------- | --------------------------- | ----------------------------- |
| `idle`          | 未开始 / 双项 granted / 无法确认                                | 无                          | 下一次启动或 focus            |
| `checking`      | 启动延迟 1.2s 后查询中                                          | 无                          | 查询返回                      |
| `gated`         | driver 可用且某项为 false，且未被同签名 dismiss                 | 引导卡（展开）              | 去授权 / 稍后                 |
| `granting`      | 用户点「去授权」                                                | 引导卡（按钮 loading）      | 轮询到就绪 / 超时 / 失败      |
| `collapsed`     | 用户点「稍后」，或 24h 内已有同签名 dismiss                     | 一行胶囊                    | 胶囊[查看]/[去设置]/[×]       |
| `runtime-missing` | driver 不可执行（`reason=driver-missing`）                    | 卡片：运行时未安装          | 关闭（同缺口 24h 内不再弹）/ 打开设置 |

## 4. UI 契约

- **展开卡**：右下角 `fixed`，`w-[380px]`，`rounded-xl`，`bg-card`，`border`，`shadow-lg`
  （设计规范「重要浮层」档）。无遮罩、无焦点陷阱，不阻塞主界面；`Esc` 关闭等同「稍后」。
- **内容**：标题 + 用途说明 + 两项权限行（名称 / 用途 / 状态）+ 路径提示。
- **动作**：主按钮「去授权」打开 `RexynCuaGrantDialog`；次按钮「稍后」。不出现表单输入。
- **授权弹窗**：应用内 Dialog，文案走 i18n 跟随设置语言；两项权限各自带状态，
  未授权行可直接拖进系统设置列表（Electron `startDrag` 拖出 app bundle），
  「打开设置」直达对应隐私面板；两项都授权后自动关闭。**不调用上游 `permissions grant`**，
  因此不会再出现 CuaDriver 的英文窗口。
- **收起胶囊**：同一位置的一行，`电脑控制待授权` + 「查看」+「去设置」+「×」。`×` 只隐藏本次会话。
- **路径文案**（固定）：`设置 → 基础设置 → 电脑控制`。「去设置」通过
  `setPendingSettingsSection("computerUse")` 直达该分区。
- **设置页**：同一分区只有一组权限行（「电脑控制引擎」+ 辅助功能 / 屏幕录制），
  与启动卡共用 `RexynCuaGrantDialog`。
- **授权返回**：轮询真值，不复用旧快照；成功后清除 dismissal。

## 5. 与既有引导的关系

| 引导                    | 权限主体      | 触发                  | 形态                | 去重                                     |
| ----------------------- | ------------- | --------------------- | ------------------- | ---------------------------------------- |
| 启动自检（本 spec）     | cua-driver    | 应用启动              | 非模态右下角卡      | 同缺口签名 24h 内只弹一次大卡            |
| 设置页「Rexyn 运行时」  | cua-driver    | 用户进入设置          | 设置行内按钮        | 无（常驻入口）                           |
| 设置页原版权限行        | zcode-cua     | 用户进入设置          | 设置行内按钮        | 无（常驻入口）                           |
| 任务内 `request_access` | zcode-cua     | Agent 调用 CUA 工具时 | 全局 ConfirmDialog  | 同 `workspace+session+turn+missing` 一次 |

启动自检与设置页卡片共用 `useRexynCuaPermissions`（查询 + grant + 轮询），保证单一实现。

## 6. 边界

- 只在 `isDesktop && isMacDesktop` 生效；Windows/Linux/Web 不渲染。
- 状态来自 `cua-driver permissions status --json`；driver 路径解析与 `@rexynops/cua` 一致
  （`REXYN_CUA_DRIVER` 优先，否则 PATH 中的 `cua-driver`）。
- `available: false` 分两类：`driver-missing` 提示安装；其余静默。
- 启动查询只读，不触发系统弹窗；授权才调用 `permissions grant`。
- 不请求麦克风、通知等按需权限；这些仍在首次使用时引导。
- 不在渲染层推断 TCC：状态随时可能被用户在系统设置里撤销，每次 refresh 都是真实查询。

## 7. 验证

- 类型：`npx tsc -b packages/shared`、`npx tsc --noEmit -p packages/ui`、
  `npx tsc --noEmit -p packages/desktop/tsconfig.renderer-services.json`。
- Lint：`npx oxlint` 覆盖全部改动文件（React hooks 规则）。
- 手工场景：
  1. driver 已安装、双项已授权启动 → 无任何权限 UI；
  2. 撤销辅助功能后启动 → 1.2s 内出现引导卡，点「去授权」拉起 CuaDriver 引导窗口；
  3. 授权完成 → 轮询到就绪后卡片消失并提示成功；
  4. 点「稍后」→ 收起胶囊 + 一次性提示路径；点「去设置」→ 设置页直达「电脑控制」；
  5. driver 未安装 → 卡片显示「运行时还没有安装」，按钮打开设置；
  6. 24h 内二次启动 → 只显示胶囊；缺口变化 → 重新弹大卡；
  7. 设置页「Rexyn 电脑控制运行时」卡片与启动卡状态一致。
- 不新增 App 业务单测（仓库测试策略：App 业务单测已退役）。

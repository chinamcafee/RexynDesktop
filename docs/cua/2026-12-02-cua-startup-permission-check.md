# CUA 启动期系统权限自检 Spec

- 日期：2026-12-02
- 状态：已实施
- 关联：[`2026-08-25-cua-request-access-onboarding-spec.md`](./2026-08-25-cua-request-access-onboarding-spec.md)

## 0. 先厘清权限主体

电脑控制是 **RexynDesktop 的内置能力**，授权主体只有一个：**RexynDesktop 自己**。
用户不需要（也不应该）在隐私列表里看到任何「驱动」条目。

| 层 | 实现 | 说明 |
| --- | --- | --- |
| 引擎 | `@rexynops/cua` + `vendor/cua-driver` | `REXYN_CUA_MODE` 默认 `driver` |
| 运行模式 | **embedded**（`CUA_DRIVER_EMBEDDED=1`） | 驱动不申请自己的 TCC 身份，作为子进程继承 RexynDesktop 的授权 |
| 引擎容器 | `/Applications/RexynDesktopCU.app` | 仅承载二进制；embedded 模式下 **不出现** 在隐私列表里 |
| 授权主体 | RexynDesktop | 系统设置里只有它一条；`AXIsProcessTrustedWithOptions` 由它发起 |
| 设置入口 | `设置 → 基础设置 → 电脑控制` | 只有一组权限行 |

`check_permissions` 在 embedded 模式下的自述即可验证：

```json
{"source": {"embedded": true, "attribution": "host",
            "note": "No separate driver grant exists or is needed.
                     The driver never raises its own prompt."}}
```

**为什么 bundle 名是 `RexynDesktopCU` 而不是 `RexynDesktop-CUA`**：驱动二进制把
`CuaDriverLocal`（14 字节）编译进了路径判定（`bundle.rs` 的 `LOCAL_APP_NAME` /
`path_is_local` / `is_executable_inside_cuadriver_app`），上游没有可配置入口。
本仓库用 **等长字节替换** 打成品牌二进制（`scripts/rexyn-cua/install-branded-driver.sh`），
14 字符是硬约束：短于或长于都会破坏 Mach-O 里的字符串布局。

仓库里的 `packages/zcode-cua` 是开源占位包，不参与 Rexyn 的实际桌面操作。

### 两类权限的登记方式不同

| 权限 | 触发方式 | 结果 |
| --- | --- | --- |
| 辅助功能 | `systemPreferences.isTrustedAccessibilityClient(true)`（内部 `AXIsProcessTrustedWithOptions(prompt)`） | 系统弹窗，并把 RexynDesktop 写入列表 |
| 屏幕录制 | 随包助手 `Resources/rexyn-screen-permission` 调 `CGRequestScreenCaptureAccess()` | 系统弹窗，并把 RexynDesktop 写入列表 |

**屏幕录制不能用 `desktopCapturer.getSources` 代替**：它只枚举可捕获的源，不会调用 TCC，
用户点了「去授权」后系统列表里什么都不会出现（实测连 `kTCCServiceScreenCapture` 记录都不会创建）。
助手由主进程 spawn，是 RexynDesktop 的子进程，责任链归属主 app，因此登记的是 RexynDesktop
而不是引擎。

### 本地打包必须用固定证书

`afterPack` 会在追加 Bridge / 引擎 / 授权助手之后重签。**必须先用
`scripts/rexyn-cua/setup-signing-cert.sh` 安装 `Rexyn Local Development` 自签名证书**：
ad-hoc 签名的指定需求是 `cdhash`，每次打包都会变，已授予的辅助功能 / 屏幕录制立即失效，
且系统设置里还残留「已开启」的假记录，极易误判为授权成功。
证书签名的指定需求是 `identifier "com.rexynops.desktop" and certificate root = H"…"`，
跨构建稳定，重新打包不影响已有授权。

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
| `runtime-missing` | driver 不可执行（`reason=driver-missing`，**600ms 重试后**仍不可用） | 卡片：运行时未安装 | 关闭（同签名 24h 内不再弹）/ 打开设置 / **5s 自动复检通过则自动收起** |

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
- **瞬时缺失不算缺失**：路径检查与探针 ENOENT 各重试一次（600ms 后重新解析路径），
  只有两次都失败才落 `driver-missing`。应用被安装/更新替换时不再留下假告警。
- **出现后会自愈**：缺卡展示 5s 后自动复检一次，引擎恢复则卡片自动收起，无需用户点关闭。
- **开发形态（vite dev）静默**：未打包时缺引擎是配置常态，不出卡片；提示文案也改为
  「开发模式未找到内置电脑控制引擎」，不引导"重新安装"。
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

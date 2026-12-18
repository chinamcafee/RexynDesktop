## 核心原则

- 新增或修改行为前，先更新对应 spec；目录不存在时按需创建。先明确产品规则、状态所有者、接口和验收场景，再实现代码。
- 以当前检出的源码、`package.json` 和架构策略为准。说明中只保留当前仓库提供的功能、命令和文件；删除功能时同步清理指令和技能中的引用。
- 定位问题时，未明确要求修改代码就先调查原因。结合源码、日志和运行时证据，区分已确认原因与待验证假设。
- 保留与任务无关的本地改动，不自行恢复已移除的模块或内部依赖。

## 命令与仓库结构

开工前运行 `node scripts/check-workspace-freshness.mjs` 检查基线。Node 版本以 `mise.toml` 为准。

以下命令从仓库根目录执行：

| 用途             | 命令                                                      |
| ---------------- | --------------------------------------------------------- |
| 类型检查         | `pnpm typecheck`                                          |
| Lint             | `pnpm lint` / `pnpm lint:fix`                             |
| 格式检查         | `pnpm fmt:check`                                          |
| 桌面开发         | `pnpm dev:desktop`                                        |
| Web 开发         | `pnpm dev:web`                                            |
| 提交前检查       | `pnpm verify:pre-push`（工作区、Lint、schema 与架构检查） |
| 架构检查         | `pnpm architecture:check --changed`                       |
| 模块阅读包       | `pnpm architecture:context <module-id>`                   |
| 未使用依赖与导出 | `pnpm knip`                                               |
| 导出引用查询     | `pnpm dep:refs --list-exports <file>`                     |

App 业务单测已退役，不新增或恢复 App 业务单测 test/spec 或 `contract.test.ts`；保留 CLI、CUA、E2E、浏览器验收和工程门禁测试。工程 Vitest 使用 `pnpm test:engineering <文件>`，push 自动运行 `pnpm test:engineering:affected --scope push`，CLI/CUA 使用各包独立入口，不默认全量。范围见 [测试规格](docs/testing/unit-test-quality.md)，推送合同见 [pre-push 说明](docs/testing/pre-push-hook.md)。

测试入口以目标包当前的 `package.json` 和实际测试文件为准，不假定存在统一的单测或 E2E 命令。

- `packages/desktop`：Electron main、host、renderer。
- `packages/web`、`packages/server`：Web 客户端与服务端。
- `packages/ui`：共享 React 组件、hooks 与 Zustand store。
- `packages/services`：业务服务；`packages/rpc`：RPC 框架。
- `packages/shared`：共享协议与类型；`packages/client`：Agent 客户端 SDK。
- `apps/zcode-cli`：Agent CLI 与运行时。
- `CONTEXT.md`：插件商店领域词汇；修改相关 UI 前阅读。
- `DESIGN.md`：UI 设计规范；修改 UI 前阅读。

## 实现与验证

- 代码改动使用 `.agents/skills/architecture-governance/SKILL.md`，先运行架构检查，再读取目标模块的受控上下文。
- 避免重复状态和多条写入路径。明确唯一所有者、接口、依赖方向、事件顺序与幂等边界，不能用超时掩盖同步问题。
- App 行为改动先更新 spec，确定 E2E、浏览器验收或可重复运行时场景；交互改动先维护 E2E 再改实现。工程工具、CLI/CUA 先补其回归测试。实际执行必要验证，未执行或环境受限时如实说明。
- 修复 bug 时用中文注释说明原因和修复依据。发现设计缺陷时先与用户对齐，不不断增加兜底分支。
- PR 描述须说明背景、设计意图与修改前后行为；包含 bugfix 时逐项说明触发场景、根因证据、修复机制及回归验证，并尽量关联已有工单链接。未确认的根因或引入提交如实标注，不根据模块或时间接近推断归因。
- 涉及状态、时序、远端或异步同步的方案，用图展示所有者及事件顺序。
- 必须执行 `pnpm typecheck` 和 `pnpm lint`，报告真实结果，不将已有失败写成通过。
- 修改 React 组件或 hooks 后，必须运行 `pnpm lint`（Oxlint），检查 `react/exhaustive-deps` 和 `react/rules-of-hooks`。复核本次改动新增及相关的缺失、多余、不稳定依赖与调用位置诊断，不能因仅告警或退出码为 0 就忽略，也不机械补齐整个对象依赖或禁用规则。被根配置忽略的文件须按 [React Hooks 检查](docs/testing/react-hooks-lint.md) 补做专项扫描；渲染问题仍须运行时验证。
- 使用异步文件和网络 IO；跨包导入使用公开入口，遵守现有路径别名。
- 禁止 UI 直接调用 Repo、Service 引用 Runtime 具体实现、跨域导入实现细节及循环依赖。

## UI 与平台边界

- 遵守 `DESIGN.md`，复用已有组件，兼顾桌面与手机 Web 的布局、交互、主题和国际化。
- 组件通过 `packages/ui/src/hooks/` 访问服务；平台操作通过 `IPlatformService`（`packages/shared/src/platform.ts`），不直接调用 `window.zcode`。
- 通过依赖注入处理 Desktop、Web、本地和远程环境的差异，并兼顾 Windows、macOS 和 Linux。
- Zustand 状态位于 `packages/ui/src/store/`。广播同步的主题、语言等字段需要防止回环；UI 局部状态不应被误当作服务端事实。
- hooks 中含 JSX 的文件使用 `.tsx`。

## 进程、协议与远程控制

- Desktop app 通过 stdio 与 Agent 通信。协议改动同步更新 `packages/shared/src/zcode-protocol/index.ts`，提供严格类型与运行时校验。
- Main 负责窗口、原生操作、进程调度和消息转发，不承载 task/session 业务状态。
- 每个窗口使用一个 window-scoped Local Host；本地 workspace 共享该 Host。远程 workspace 由窗口内的连接注册表管理，不另建 Desktop Remote Host。
- 手机远控连接桌面已有 Host attachment，复用会话运行时；不为手机另起 Agent、Local Host 或远程会话。
- Desktop 的 `desktop-continuous` 实时链路与手机的 `web-remote-replayable` 恢复链路必须明确区分。修改 stream、snapshot、queue 或重连时，同时验证两种语义。
- 外部 relay 与 Main 只做鉴权、配对、心跳、转发及 attachment 调度，不保存任务队列、快照等业务状态。
- 已接受的 busy/running 输入由 CLI/runtime `CommandInbox` 串行 admission；Renderer 只保留未提交草稿与 pending optimistic overlay，Host owner/lease 负责路由。
- 保留 owner/lease、跨 Host 路由和 stale run 防护，不能仅根据单一路径删除边界判断。

## Workspace Identity

- `workspaceIdentity` 用于身份隔离，`workspacePath` 用于文件操作、命令 cwd、Git 和路径展示。
- 身份 key 统一为 `workspaceIdentity?.trim() || workspacePath`，适用于去重、绑定、缓存、队列、持久化和请求关联。
- 远程链路贯穿传递 `workspaceIdentity` 与 `remoteSessionId`，不得仅按路径匹配。
- 新接口保留本地路径 fallback；远程 identity 复用现有构造和解析工具，不在业务代码中手写格式。

## 日志

- UI 使用 `packages/ui/src/logger.ts`，不直接使用 `console.log` 或 `window.zcode?.log`。
- Agent/session/runtime 相关服务日志使用 `createServiceLogger(scope)`（`packages/services/src/logger/serviceLogger.ts`）。
- `debug` 用于协议原始数据、流式 chunk 和逐条工具更新等高频诊断，生产环境不落盘。
- `info` 用于进程和会话生命周期、权限结果、一次性初始化等生产可用事件。
- `warn` 用于可恢复异常；`error` 用于崩溃、握手失败、鉴权丢失等不可恢复错误。
- 不在日志、示例或提交中写入凭据、真实用户数据和内部服务地址。

## RexynOps 工作台（2026-12 起）

- 入口：`packages/ui/src/rexyn/workbench/`。工作台按项目、部署、运维三个任务分区组织。
- 项目详情内六页：仪表盘、资源、访问、运维、团队、中继；分别对应 `ProjectDashboardPanel`、`ProjectCapabilitiesPanel`、`ProjectAccessPanel`、`ProjectOpsPanel`、`ProjectTeamPanel`、`ProjectRelayPanel`。
- 设备管理由左侧「RexynOps」的 `RexynOpsPage` 承担。项目操作从项目与环境核对归属，工作台不提供脱离项目的通用操作面板。
- **Composer 归属只有一个控件**（`RexynProjectComposerMenu`）：未绑定显示「独立会话」，已绑定显示项目名；新建分「部署项目（再选模板）」与「独立会话」。禁止再引入 K3s/kkRepo/Demo 三 chip 或第二个项目下拉。
- 所有写操作走 `/api/v2`，错误 envelope 为 `{code,message,nextStep}`；不要在前端吞掉 `nextStep`。
- 计划步骤若带 `input`，专家模式才展开；默认只看阶段/能力/风险/审批。
- 中继默认关：UI 不主动轮询中继数据；关闭态下不要隐藏入口，要显示"未开启 + 一个开启动作"。
- **控制台/授权复用右侧内置浏览器面板**：主进程只发 `rexyn:console:open` 通知（含 `session_id`/`tab_id`/`expires_at`），渲染层校验后必要时切到票据会话、在右侧「浏览器」面板打开/激活精确标签并展开面板；RexynOps 视图同样显示右侧面板，并在视图右上角提供与新建任务一致的 `WorkspaceSidePaneToggleButton`（`AnimatedSidePanePanel.isVisible` 放行 `workspaceMainView === "rexyn"`）。禁止另开独立「受管控制台窗口」。
- 改 UI 后验证：`npx tsc --noEmit -p packages/ui` + `npx oxlint packages/ui/src/rexyn`。
- **云账号页的动作带属于面板**：三张卡在云页签里渲染为面板容器顶部的分段带（无独立卡片边框、
  与厂商轨同一左边线、当前云芯片用 primary 与轨道选中项同色），不要在页面上再放一排独立卡片。
- **跨组件上报用稳定回调**：任何 `onXxx` 传给子组件的 effect 都会进依赖数组，父组件内联箭头会造成
  setState 死循环（React #185）。用 `useCallback` + 值相等短路。
- **页面级快捷入口必须带作用范围**：三张卡（接管云账号 / 接入机器 / 盘点资源池）的文案与
  提示词由 `packages/ui/src/rexyn/quickActions.ts` 的 `buildQuickActions(vendor, count)` 生成，
  不许在 JSX 里写死某朵云。没有当前云时必须让 Agent 先问，不能替用户挑一朵；
  「接入机器」与云无关，不加范围芯片。
- **云账号页按多云设计，不许写成腾讯云专用页**：`RexynCloudPanel` 只消费 `/api/cloud/vendors`
  的 `VendorState[]`——厂商轨、聚合条、跨云能力对照全部由数据驱动，没有厂商分支。
  新增一朵云 = 注册 adapter，不改这一层。切云必须清空上一朵云的实例与勾选。
  未接入厂商只在「添加云」里以只读状态出现（数据来自 `providers.ts`），不给假的接管入口。
- **人机验证只维护一份**：`resources/rexyn-skills/human-verification`。提示词里只引用、不复述阶梯；
  每个 Rexyn 会话由 `handleStartRexynVibe` 统一补对话约定与技能。
- **电脑控制的授权主体只有一个：RexynDesktop 自己**。引擎（`@rexynops/cua` +
  `vendor/cua-driver`）以 **embedded 模式**（`CUA_DRIVER_EMBEDDED=1`）运行，不申请
  自己的 TCC 身份，权限继承宿主；系统设置里只应出现 RexynDesktop 一条。用户可见处禁止
  出现 ZCode / CuaDriver 命名，也禁止再引入「驱动单独授权」的表述。
- **引擎是主 app 的私有组件，不能进 /Applications**：位置为
  `RexynDesktop.app/Contents/Frameworks/RexynDesktopCU.app`（打包时由
  `afterPack:copyRexynCuaEngine` 复制）。理由：`LSUIElement` 只隐藏 Dock 与 ⌘Tab，
  **Launchpad 会列出 /Applications 下所有 .app**，放外面用户就会看到一个不该打开的图标。
  仓库内构建产物在 `packages/desktop/resources/rexyn-cua/`（gitignore），
  由 `scripts/rexyn-cua/install-branded-driver.sh` 生成。
- **引擎目录名 `RexynDesktopCU` 是硬约束**：驱动二进制把 `CuaDriverLocal`（14 字节）
  编译进了路径判定，本仓库靠等长字节替换打品牌包。改名/改长会直接让驱动拒绝启动，
  不是可随手重构的字符串。embedded 模式下它也不应出现在隐私列表里。
- **dev 版没有独立 TCC 身份，不要用它验证授权**：dev 由终端/WorkBuddy 的 shell 拉起，
  macOS 把授权责任归给那个宿主，所以 `check_permissions` 永远读到宿主的权限（看起来
  「已授权」）。要验证或使用真实授权，必须用打包版 `/Applications/RexynDesktop.app`
  （bundle id `com.rexynops.desktop`），由 LaunchServices 启动；只有它会以自己的名字
  出现在「隐私与安全性」里。重置授权用 `scripts/rexyn-cua/reset-permissions.sh`，
  该脚本只动 RexynDesktop 的记录，不碰宿主。
- **启动期系统权限自检只有一处**：`packages/ui/src/rexyn/StartupPermissionGuide.tsx` +
  `packages/ui/src/hooks/useRexynCuaPermissions.ts`（规则见
  `docs/cua/2026-12-02-cua-startup-permission-check.md`）。只在 macOS 桌面端、引擎可用且
  某项未授权时出现。非模态、可稍后处理，拒绝后必须保留
  `设置 → 基础设置 → 电脑控制` 的直达入口。不要在设置页之外再造第二套权限状态或授权入口。
- **授权只用 RexynDesktop 自己的弹窗**：`packages/ui/src/rexyn/RexynCuaGrantDialog.tsx`，
  文案走 i18n 跟随设置语言；**禁止调用上游 `cua-driver permissions grant`**——它会拉起
  驱动自带的英文 SwiftUI 窗口（标题 `Set up …`）。该窗口在任何场景下都不允许出现：
  启动自检卡、设置页「电脑控制」、深链三条入口必须全部指向 `RexynCuaGrantDialog`；
  改完要在构建产物里确认 `permissions grant` 调用为 0。
- **屏幕录制授权必须走系统 API**：`resources/rexyn-screen-permission`
  （源码 `packages/desktop/scripts/rexyn-screen-permission.c`，调用
  `CGRequestScreenCaptureAccess()`）。**不要用 `desktopCapturer.getSources` 当作授权请求**——
  它只枚举源，不会把 app 写进「录屏与系统录音」列表，用户点了不会有任何反应。
  助手由主进程 spawn，责任链归属 RexynDesktop，登记的就是主 app。
- **安装包版本**遵循[桌面打包规格](docs/electron/desktop-bundle.md)。每次打包用 `<主版本>-SNAPSHOT-YYYYMMDDHHmm`，日期与 24 小时制时分取北京时间。核对文件名、包内版本和「关于」，同批制品同号。主版本来自根 `package.json`，禁止把打包时间写入远端制品版本。
- **kkRepo 镜像必须随正式包分发**：打包前设置 `REXYN_KKREPO_IMAGE` 为已核验的 `kkRepo/dist/kkrepo-image-amd64.tar`（默认 `../RexynDevtronEcosystemProjects/kkRepo/dist/kkrepo-image-amd64.tar`，217,551,872 B，sha256 `e0104610a51173e48f49889e2b715f587b24bf2c4e970b994a53ccd986a8ac66`）。`electron-builder.config.js` 只有在检测到该环境变量时才会把 tar 复制到 `Contents/Resources/kkrepo-image-amd64.tar`；Bridge `registryinit.FindImage` 默认先读 `rexyn-bridge` 同目录（即 `Contents/Resources/kkrepo-image-amd64.tar`），再兜底 `$REXYN_HOME/assets/kkrepo-image-amd64.tar`。漏传会让 `rexyn_delivery_preflight` 显示 `image.available=false`、`rexyn_delivery_start` 报 `409 image_required`。每次正式打包/覆盖安装后必须核对包内文件与 sha256。
- **本地打包必须用固定签名证书**：先跑 `scripts/rexyn-cua/setup-signing-cert.sh`
  （生成 `Rexyn Local Development` 自签名证书）。ad-hoc 签名的指定需求是 cdhash，
  每打包一次就变，已授予的辅助功能 / 屏幕录制会立刻失效，且列表里残留「已开」的假记录。
  `afterPack` 会在追加 Bridge / 引擎 / 授权助手之后自动重签，无证书时退回 ad-hoc 并告警。
- 详细设计见 `docs/RexynOps-DevDocs/30-vibeops-architecture/README.md`。

### CUA 命令名与 PATH（2026-12-09）

内置引擎二进制叫 `cua-driver-local`（避免与用户自装的 `cua-driver` 撞名），但它不在 PATH 上，
旧技能按 `cua-driver` spawn 会 ENOENT。现在主进程在生成 agent 环境时：

- 在 `~/.RexynDesktop/bin/cua-driver` 建软链指向内置引擎；
- 把该目录前置到 `PATH`。

**不要**向 host 环境注入 `REXYN_CUA_DRIVER`：host 启动期会把它当"外部驱动已就绪"信号，
缺 launcher 参数时会让 host fork 直接失败。统一用 `~/.RexynDesktop/bin/cua-driver` shim（PATH 前置）。
因此技能里直接调 `cua-driver` 即可，**不要**改内置 app 的可执行名——它属于 TCC 授权主体，
改名需要重签与重新授权。Rexyn 自带技能仍优先用 `mcp__computer-use__*` 工具。

### 数据目录纪律：禁止读写 `~/.zcode`（2026-12-09）

RexynDesktop fork 自 ZCode，但 `~/.zcode` 属于**独立安装的 ZCode**。任何情况下都不得读写该目录。

已修正的越界点：

| 位置 | 原行为 | 现在 |
| --- | --- | --- |
| `desktopSessionDebugLog` 回退根 | `~/.zcode/cli` | `<REXYN_HOME>/cli` |
| MCP 用户级配置（desktop） | `~/.zcode/cli/config.json` | `~/.RexynDesktop/cli/config.json` |
| MCP 用户级配置（services/mcp-sync） | 同上 | 同上 |
| 受管 worktree 根 | `<dataBaseDir>/.zcode/worktrees` | `<dataBaseDir>/.RexynDesktop/worktrees`（已是 Rexyn 根则不重复拼） |
| 远端 server 安装根 | `~/.zcode/server` | `~/.RexynDesktop/server` |
| 远端共享凭据 | `<dataBaseDir>/.zcode/v2/credentials.json` | `<dataBaseDir>/v2/credentials.json` |

**仍然允许**：`<workspace>/.zcode/*`（项目级 hooks/skills/commands/mcp 配置）——那是项目配置，不是用户目录；
但若 workspace 恰好是 `$HOME`，必须拒绝（待补校验）。

验证方式：`lsof -p <Rexyn 主进程及其子进程> | grep \.zcode` 必须为 0。

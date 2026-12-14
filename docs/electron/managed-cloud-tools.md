# 受管云工具和交付交接

Cloud CLI 随本机 Bridge 原子安装。操作系统、架构、目录版本、权限和签名必须匹配。工具版本或路径不能由会话指定。构建回归覆盖缺工具、无效签名、临时目录、平台不符、未知目标、重放和意外输出。安装前检查候选实物，安装后回读，禁止在已签名应用内修补。

```text
工作台或 Agent → Bridge 解析云适配与费用 → 无凭据工具准备 → 原生接口 → 结果核对
                  ↓ 授权缺口                                      ↑
           限定窗口与任务 → 浏览器操作 ⇄ 受限原生控件 → 只读核实后恢复
```

Bridge 拥有执行状态与版本，Desktop 主进程拥有受管窗口与签名。UI 显示已核验的工具状态、执行路径、报价覆盖、授权缺口与回查状态。桌面端不维护厂商命令或价格逻辑。辅助交互只允许已批准范围，失焦、站点或身份变化、发送结果不明均暂停。操作者本人登录与审批不委托。重复恢复或重复操作不得产生新订单。验收时使用合成项目和控制台，核对深浅主题与窄宽布局。

## Controlled console assistance

A Bridge-issued delivery ticket binds the approved job, step, principal, driver, desktop epoch and short deadline. Only the main process may claim and report a ticket. The renderer cannot request a signed command on this route. The local session may request review but supplies no URLs, coordinates, selectors or scripts. Restrict execution to an owned, current, foreground guest, a registered HTTPS origin, a verified account marker and the exact read-only control declared by the adapter. A dispatch with uncertain outcome is never retried. Permit one in-view CUA handoff only after a positive pre-dispatch failure, fresh target geometry and a capture, then observe via the browser. Do not forward pixels or page contents to the model. Signed evidence reports an enum and per-driver attempts only. The original delivery must still verify any grant by API.

## Guest ownership

```text
Controlled main window → request foreground tab → verify owner session and guard generation
                                         ↓
Bridge claim → reserve visible guest → signed begin → observe site and subject
                                         ↓
                 release input lock ← bounded readback ← single permitted navigation
                                         ↓
                           typed report → original task remains blocked
```

Only one managed review may reserve a guest at a time. Refuse if a browser command or recording is active in the same window. While reserved, new agent commands in that window must not interleave. Keep lifecycle cancellation available. Release on every exit. Require the original local session for automatic review, keep operator-only guidance for projects without a session. An ordinary console login task only observes an active visible guest on the exact registered HTTPS origin. Never use a sibling domain, another window, an unparseable address or a previous manual confirmation as proof. No title, query, fragment, pixels or page text may enter a task receipt.

The isolated Electron acceptance uses a temporary profile and a synthetic HTTPS handler. It checks the real guest manager, a semantic navigation, a graphic link, a blocked target, a mismatched role and session, a stale binding and an interrupted dispatch. It issues no cloud calls.

## Acceptance surface

The account view lists every managed driver returned by the local Bridge with version, inventory and delivery support. Environment creation starts unselected. Disable unsupported writes and keep usable read-only details. An unknown imported credential must never trigger a probe against another cloud. The project delivery view shows the selected environment, coverage and receipts including the currently live lease. The signed fee card uses the plan's comparison and currency. No progress or approval depends on an inferred vendor, machine name or historical port. The scope review separates one-shot read-only console help from approval. The E2E covers a fourth synthetic cloud, blocked interaction, an expired lease with a stale port, safe human recovery, the existing three stages, English and Chinese, narrow view, light theme and dark theme.

## Packaging and readback

The assembly hook builds the target installations afresh from the sibling control plane. A loose development Bridge cannot supply the packaged runtime. All precompiled command mappings are enumerated in the cloud pack owned by the control plane. The desktop integration knows only the platform, architecture, build entry, release digest and verification command. No separate CLI runtime or per-user setup is required. The optional external Bridge has no managed desktop grant key. A packaged supervisor prefers the embedded binary and will not select an ambient executable override.

`afterPack → sign command programs → hash and sign release.json → link pins into Bridge → sign Bridge → check embedded release → seal application → afterSign compare final digests`

Check the declared OS, architecture, regular files, signatures, action counts, program digest and the Bridge's fresh zero-account receipt. Reject a stale, incomplete, duplicated or differently signed release. Native checks run with an isolated empty profile before installer creation. Foreign builds can validate file bytes only, and require target-host acceptance. Installed apps do not need the build directory. Preserve the normal developer-only preparation entry for source development.

If comparison data becomes invalid while the fee details are scrolled, disable approval and keep the reason visible next to the decision controls, even in a short window.

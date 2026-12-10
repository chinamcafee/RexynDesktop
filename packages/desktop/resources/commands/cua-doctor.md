---
description: 自检 computer-use 驱动（版本 / 权限 / daemon），失败就停手
---

先调用 `rexyn_cua_doctor` 工具（无参数），把返回的 JSON 原样贴出来，然后按下面的规则判断，不要执行任何页面点击或截图：

- `ok: true`：驱动可用（版本、Accessibility、Screen Recording、daemon 全通过），可以继续后续任务。
- `ok: false` 且 `accessibility` 或 `screen_recording` 为 false：告诉我去系统设置给 RexynDesktop 授权，然后停下。
- 返回 `cua-driver shim 不存在`：告诉我重启 RexynDesktop，然后停下。
- 返回 `ERROR: spawn ... ENOENT`：把原始错误贴出来并停下，不要尝试其它点击路径。

只做这一件事，不要顺带操作浏览器或桌面。

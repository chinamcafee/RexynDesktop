# 控制台接管通道策略

接管公有云 Web 控制台时，通道选择不交给模型临场判断：模型倾向"再试一次"，
而控制台风控最恨重复尝试（连点发码会锁定、重复提交会落库）。

`nextChannel(action, attempts)` 只看**错误类型**：

- `not-found` / `not-interactable` / `obscured` / `timeout` / `stale-snapshot` → Browser Use 切 Computer Use
- Computer Use 再失败 → 交给人，不回切（同通道连败两次，第三次大概率还败）
- `permission-denied` / `needs-human` / `invalid-input` → 直接交给人，换通道没有意义
- 短信验证码恒为人工环节（Agent 点发送、用户交码），且不占用重试额度
- 重试额度：navigate 3、click/fill/select/read/captcha 各 2、submit 与 sms-send 各 1
- 额度用尽一律交给人，**不返回"失败"**——调用方拿到空值最容易自己乱试

`canSubmit` 要求必填项、验证码、按钮可用三项同时满足，因为控制台提交即落库，回滚要人工。

```text
browser 失败(可切换类) → computer 失败 → human
browser 失败(权限/需人) → human
```

测试：`packages/desktop/test/consoleTakeoverPolicy.test.ts`。

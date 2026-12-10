# 生产制品核对与生产试验

- `verifier.ts`：从真实入口请求页面与脚本，沿 import / 动态 import 逐段取回制品。判闭环的条件：
  1. 页面与入口脚本都可达；
  2. 静态引用链最终回到入口脚本；
  3. 路径上每一段都取到同版制品（`ARTIFACT_VERSION` 一致）；
  4. 任何请求失败都进入 `missing`，并写明「从哪个制品、哪条引用、请求什么地址、失败原因」。
  另外会把「SPA 回退成 HTML 的 200 响应」判为缺证，因为这类响应会让动态导入在运行时失败。
- `trials.ts`：试验记录独立存 `chunk-station:trials`，闭环存档存 `chunk-station:closures`。
  `baseline` / `baselineSnapshot` 冻结原试验当时能确认的范围；后续证据只追加，
  另一版本（`scope: 'foreign'`）和事后复核（`scope: 'review'`）单独列，不并进原确认范围。
- 页面：`views/CycledClosurePanel.vue`（循环依赖页）、`views/SplitTrialPanel.vue`（拆分策略页）。

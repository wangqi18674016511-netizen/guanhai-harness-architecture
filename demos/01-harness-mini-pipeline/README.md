# 最小 Harness 端到端闭环

使用服饰跨境电商合成数据，走完从配置快照、图谱路由、上下文装配到权限治理、输出拦截与提交的完整链路。所有预算金额与素材套数均为合成演示假设。

## 本地运行

在本目录运行。Demo 与测试均使用 Python 标准库。

```sh
make demo
make test
make serve
```

也可以直接运行 `python3 -m src.run_demo` 和 `python3 -m unittest discover -s tests -p "test_*.py" -v`。运行 Demo 会输出中文走读，并生成 [results/report.json](results/report.json)。

启动 `make serve` 后，访问 [本地 5 幕聚焦交互动画实验室](http://localhost:8765/web/)（也可直接访问免安装的 [GitHub Pages 在线版本](https://wangqi18674016511-netizen.github.io/guanhai-harness-architecture/demos/01-harness-mini-pipeline/web/)，含全景双轨推镜头、前缀缓存正反内存条碰撞、能力图谱 16 节点沿边生长、四道治理闯关滑道、⑥ 激光扫描传送带，以及底部可展开的真实 Trace 单步对账抽屉）。也可以直接打开 [web/index.html](web/index.html) 离线观看内置交互动画。

## 场景

| 场景 | 可以在报告中核对的结果 |
| :--- | :--- |
| 跨岗复合请求 | 内容域读取商品和历史素材，将长返回存入临时目录。中途补充的否定约束进入尾部最上方的免压锚点，追加记忆简报后仍复用前缀。⑥ 命中缺失合规标签后只重生成问题项，其他素材保留对象与指纹。通过拦截后写入 Canvas 并回读。投放域挂起等待独立审批，恢复前核对商品、批次与广告组，经权限网关幂等写入并回读。 |
| 冻结库存 | MCP 返回冻结状态后沿产出物到前置状态的边筛选本域工具。库存调拨通过 `handover_to_master` 转派给供应链域。 |
| 只读助理 | `Profile` 当场拒绝调预算请求，边界 Agent 生成 `budget_draft`。 |
| 恢复与交付降级 | 批次冻结并改版后返回 `reassess`。持续缺标签的素材到达重生成上限后进入带问题索引的 `downgraded_draft`，交人工处理。 |

## 运行指标

表格逐项对应报告的 `readme_metrics`。单元测试会比对表格、已生成报告和本次计算结果。

<!-- report-metrics:start -->
| 指标 | 运行结果 |
| :--- | :--- |
| 共享 MCP Server / 原子工具 | 4 / 16 |
| 场景一 · 内容域锁定工具数 | 4 |
| 场景一 · 历史素材长返回行数 | 32 |
| 场景一 · 内容域前缀重建次数 | 0 |
| 场景一 · 请求素材套数（合成演示假设） | 3 |
| 场景一 · 各套素材生成调用次数 | 1 / 2 / 1 |
| 场景一 · 调预算前值 → 实际回读（合成演示假设） | 500 → 1200 |
| 场景一 · 调预算实际写入次数（含重试） | 1 |
| 场景二 · 补挂工具数 / 前缀重建次数 | 2 / 1 |
| 场景三 · 审批挂起次数 | 0 |
| 场景四 A · 恢复后预算 / 实际写入次数（预算为合成演示假设） | 500 / 0 |
| 场景四 B · 重生成轮数 / 上限 | 2 / 2 |
<!-- report-metrics:end -->

## 沿代码走读

- `context_engine.py` 固化四层配置并锁定企业底座规则，按槽位装配前缀和尾部，将历史素材落入任务级临时文件供句柄分页使用。通道 A 简报由合成偏好填充。
- `capability_graph.py` 以共享 MCP Server 内的原子工具为节点，判定实体、状态与 Profile。沿边可查看下一跳候选，补挂仍以实际返回的当前状态为准。
- `governance.py` 实现 Profile 早拦截、边界 Agent、审批挂起、恢复前校验、网关权限交集、幂等与回读。模拟 MCP、Checkpointer 和幂等账本保存在进程内。
- `rule_engine.py` 以合成灰度评测规则版本为来源，独立检查 Schema、必填字段、完成度、本体一致性和合规条款。违规索引指向内容域 Agent Loop 的重生成范围。
- `event_log.py` 将只追加事件按 `trace_id` 回放到报告的 `traces`，用于审计与校验。上下文由任务配置、会话、工具返回和合成记忆数据装配。

架构对应 [总览](../../docs/01-harness-overview.md)、[上下文与路由](../../docs/02-context-and-routing.md)、[执行治理与进化](../../docs/03-governance-and-evolution.md) 和 [记忆与知识库](../../docs/04-memory-and-knowledge.md)。

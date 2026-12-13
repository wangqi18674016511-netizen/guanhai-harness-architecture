# 观海 Harness 架构笔记

记录「观海 Work」在某跨境服装电商的多 Agent 工作台架构：共享 Harness Runtime + 1 主控 7 域主常驻 Agent + 热插拔子 Agent，面向 Agent 工程师与 AI 产品经理。

> 说明：仓库内容已作脱敏处理，不含任何真实公司名、业务效果指标、人数或资产绝对数量；文中的走读预算与素材数量均为演示假设。

<p>
  <a href="https://wangqi18674016511-netizen.github.io/guanhai-harness-architecture/demos/01-harness-mini-pipeline/web/"><strong>▶ 打开在线交互动画实验室（5 幕聚焦拆解 · 免安装直接体验）</strong></a>
  &nbsp;·&nbsp;
  <a href="demos/01-harness-mini-pipeline/">查看 Python 标准库可运行源码与 28 项单测</a>
</p>

![一条复合请求穿过观海 Harness 双轨流水线动态演示](assets/animations/01-pipeline-panorama.svg)

## 这个仓库讲什么

这个仓库是对一套企业级多 Agent 工作台**当前架构**的完整拆解。
内容按架构总览、上下文与路由、执行治理与进化、记忆与知识库并联四个切面展开，重点讲清组件边界、数据流向和设计取舍。
这里**不是**可直接运行的框架代码，也**不是**从零入门的基础教程，而是一份面向真实业务复杂度的系统设计笔记。

## 适合谁读

- **Agent 工程师**：关注多 Agent 协作边界、上下文缓存纪律、权限拦截和记忆持久化实现。
- **AI 产品经理**：关注复杂业务域拆分、人机审批界面、产出质量兜底与受控自进化闭环。
- **企业 AI 落地实践者**：正在把单点对话助手升级为跨岗位协同工作台，需要一套可落地的治理参考。

## 整体架构

```mermaid
flowchart TB
    User["员工自然语言请求"] --> Entry["Harness 进入 四层配置合并与短期记忆挂载"]
    Entry --> Router["Harness 路由 DeepSeek V4.1 Flash 识别抽取与 Neo4j 链接筛选"]
    Router --> Main["主控 Agent 跨域拆解与派发"]

    subgraph Resident["8 个常驻 Agent 共用底座 各自独立 Session 与 Loop"]
        Main --> D1["商品企划与开发"]
        Main --> D2["全链路内容生产"]
        Main --> D3["投放增长与独立站"]
        Main --> D4["私域销售与客服售后"]
        Main --> D5["供应链与品控库存"]
        Main --> D6["物流履约与退货合规"]
        Main --> D7["经营分析与财务"]
    end

    Resident --> Plugins["热插拔子 Agent 临时 Session 只回传 JSON"]
    Resident --> Engine["循环引擎 LangGraph Checkpointer interrupt Send"]
    Engine --> Components["组件层 LangChain 模型 Tool 检索器 MCP 适配"]

    subgraph Harness["Harness Runtime 共享底座"]
        H1["插件生命周期 Manifest 与预算熔断"]
        H2["上下文装配与前缀缓存 能力图谱筛工具"]
        H3["执行治理 Profile 边界 Agent 与 Approval Gate"]
        H4["记忆协调 分级压缩 双通道 四条硬约束"]
        H5["只追加事件日志与受控自进化"]
        H6["输出拦截规则引擎 从上线评测演化"]
    end

    Resident --- Harness

    subgraph Infra["知识与执行底座"]
        PG["PostgreSQL 切片 pgvector tsvector"]
        Neo["Neo4j 本体图谱 知识 记忆 能力共图"]
        Gateway["权限网关 scoped Key 白名单 OBO 透传"]
        MCP["4 个共享 MCP Server"]
    end

    H2 --> Neo
    H4 --> Neo
    H4 --> PG
    H3 --> Gateway
    Gateway --> MCP
```

## 文章索引与阅读顺序

| 篇目 | 一句话讲什么 | 关键词 |
| :--- | :--- | :--- |
| [01 总览：为什么要为企业多 Agent 造一套共享 Harness Runtime](docs/01-harness-overview.md) | 分层骨架、六个子系统与生命周期 | 1 主控 7 域主、三层分工、六阶段生命周期、六个子系统 |
| [02 上下文装配、能力图谱路由与前缀缓存](docs/02-context-and-routing.md) | 槽位布局、能力图谱筛 2–4 个工具、前缀缓存纪律 | 四层配置快照、Manifest 四类边、沿边扩展、大返回句柄化 |
| [03 权限网关、Approval Gate、输出拦截规则引擎、事件日志与受控自进化](docs/03-governance-and-evolution.md) | Profile、Approval Gate、网关交集、⑥ 输出拦截、只追加日志与受控进化 | 边界 Agent、三级风险、OBO 权限交集、幂等回读、灰度门禁 |
| [04 四类记忆与知识库并联](docs/04-memory-and-knowledge.md) | 四类记忆、分级压缩、情节→事实→索引、知识库并联 | L1/L2/L3 分级压缩、通道 A/B、闲时整理、Agentic RAG 互锁 |

建议先读 **01** 建立全局视角，再按兴趣选读 **02 / 04 / 03**。

## 核心概念速查

| 概念 | 一句话解释 | 出处篇目 |
| :--- | :--- | :--- |
| **Harness Runtime** | 包在各 Agent 循环之外的共享运行底座，统一管插件、上下文、权限、记忆、事件日志与输出拦截 | [01](docs/01-harness-overview.md) |
| **常驻 Agent 与热插拔子 Agent** | 1 主控 + 7 域主常驻，各自保有独立 Session、Loop 与 Profile；重任务由热插拔子 Agent 在临时 Session 执行，只回传结构化 JSON 后销毁 | [01](docs/01-harness-overview.md) |
| **Manifest 四类关系边** | 原子能力注册时声明的作用实体、前置状态、产出物、权限角色四类本体边，用于自动接入能力图谱 | [01](docs/01-harness-overview.md) / [02](docs/02-context-and-routing.md) |
| **能力图谱路由** | 按当前实体、业务状态与员工角色，在 Neo4j 图谱里以单个工具节点为粒度筛出 2–4 个工具，支持沿产出物到前置状态边扩展下一跳 | [02](docs/02-context-and-routing.md) |
| **前缀锁定区与尾部追加区** | 红线、Profile 与筛出的工具在子任务周期内锁进前缀保缓存；所有动态变化内容按步追加到尾部 | [02](docs/02-context-and-routing.md) |
| **免压锚点** | 放在上下文尾部最上方、不参与压缩的核心目标、已锁定实体主键与硬限制，用户中途追加的否定约束当轮写入 | [02](docs/02-context-and-routing.md) / [04](docs/04-memory-and-knowledge.md) |
| **L1/L2/L3 分级压缩** | 窗口水位到 75%–80% 等触发时依次执行：L1 工具大返回留句柄、L2 作废方案移会话归档、L3 轻量模型异步维护条目式增量摘要 | [04](docs/04-memory-and-knowledge.md) |
| **通道 A / 通道 B** | 长期记忆双通道：通道 A 按 Staff_ID / Buyer_ID 存单主体槽位；通道 B 用 Neo4j 结构化锚点加 PG 金标池做跨岗位交接，只传索引不传原文 | [04](docs/04-memory-and-knowledge.md) |
| **情节 → 事实 → 索引** | 长期记忆三层组织：会话结束生成情节记录（PG），提炼带生效/失效/记录时间的原子事实，再以实体锚点与成品指针作索引 | [04](docs/04-memory-and-knowledge.md) |
| **闲时整理** | 在线提交只快写情节与候选事实，去重、合并、更新与失效判定交由后台闲时整理 Agent 异步完成，不阻塞实时对话 | [04](docs/04-memory-and-knowledge.md) |
| **边界 Agent** | 不做权限审核判决本身，专门接管被 Profile 或网关打回后的五种善后处置：转派、升级、降级、澄清、终止 | [01](docs/01-harness-overview.md) / [03](docs/03-governance-and-evolution.md) |
| **Approval Gate** | 高风险写操作由 LangGraph interrupt 挂起推给独立审批人（禁止自审），批准恢复前强校对象状态与批次版本，执行带幂等键并回读核对 | [03](docs/03-governance-and-evolution.md) |
| **权限网关（scoped Key / 白名单 / OBO）** | 所有 MCP 读写调用的最终确定性代码校验层，按 Agent 作用域与员工 OBO 权限取交集决定实际能否执行 | [03](docs/03-governance-and-evolution.md) |
| **⑥ 输出拦截规则引擎** | 独立于 Agent 的交付前最终拦截，规则由灰度上线评测规则演化而来，不合格返回违规码打回局部重新生成，超上限降级草稿转人工 | [01](docs/01-harness-overview.md) / [03](docs/03-governance-and-evolution.md) |
| **只追加事件日志** | 按 Trace ID 记录全链路事件用于单步回放、机评读快照取证与离线受控进化，绝不回灌进线上上下文 | [03](docs/03-governance-and-evolution.md) / [04](docs/04-memory-and-knowledge.md) |

## 技术栈

- **LangChain**：组件层（模型接入、Tool 定义与结构化输出、检索器、MCP 适配器）
- **LangGraph**：每个常驻 Agent 的 Loop 引擎（`Checkpointer` 状态持久化、`interrupt` 审批挂起、子图与 `Send` 调度）
- **PostgreSQL + pgvector + tsvector**：文档切片混合检索、任务配置快照（`JSONB`）、`Checkpointer`、情节记录与公共金标池
- **Neo4j**：企业本体图谱（知识、跨岗记忆锚点与 MCP 原子能力节点共图）
- **Redis**：会话短期工作记忆（按 `Session ID` 隔离）
- **MCP**：4 个共享 MCP Server 收口底层读写能力
- **DeepSeek V4.1 Flash**：路由阶段的意图识别、实体抽取与指代补全

## 目录结构

```text
guanhai-harness-architecture/
├── README.md
├── LICENSE
├── assets/
│   └── animations/                # GitHub 原生自动播放矢量架构动图（4 张）
├── docs/
│   ├── 01-harness-overview.md
│   ├── 02-context-and-routing.md
│   ├── 03-governance-and-evolution.md
│   └── 04-memory-and-knowledge.md
└── demos/
    ├── README.md
    └── 01-harness-mini-pipeline/  # 最小 Harness 端到端闭环 Demo + 5 幕交互动画实验室
```

可运行示例的入口和命令见 [最小 Harness 端到端闭环](demos/01-harness-mini-pipeline/)。

## Demos

- **在线交互动画实验室（无需安装）**：[点击直接进入 5 幕聚焦式交互演示](https://wangqi18674016511-netizen.github.io/guanhai-harness-architecture/demos/01-harness-mini-pipeline/web/)（含全景双轨推镜头、前缀缓存正反内存条碰撞、能力图谱节点沿边生长、四道治理闯关轨道、⑥ 输出拦截传送带，以及底层真实 Trace 对账）。
- **离线可运行源码与单测**：使用 Python 标准库离线验证图谱路由、前缀锁定、审批与网关交集，以及 ⑥ 输出拦截规则引擎的局部重生成（`make demo` / `make test` / `make serve`）：[demos/01-harness-mini-pipeline/](demos/01-harness-mini-pipeline/)

专项验证规划见 [demos/README.md](demos/README.md)。

## 说明与免责

- 本仓库内容基于个人项目实践整理并已完成脱敏处理，不涉及任何真实公司信息与商业机密。
- 文中走读案例出现的预算金额与素材数量均为机制说明用的演示假设。
- 所有观点与设计取舍仅代表个人工程总结，不代表任何公司的官方立场。
- 欢迎通过 GitHub Issue 交流讨论或指正疏漏。

## 许可

本仓库采用 **CC BY-NC-SA 4.0** 许可协议，详见 [LICENSE](LICENSE)。转载请注明出处并附本仓库链接。

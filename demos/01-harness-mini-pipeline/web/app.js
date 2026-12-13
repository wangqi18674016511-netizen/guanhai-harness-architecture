"use strict";

(() => {
  const byId = (id) => document.getElementById(id);
  const ASSUMPTION = "所有预算金额与素材套数均为合成演示假设";
  const isRecord = (val) => val !== null && typeof val === "object" && !Array.isArray(val);

  function el(tag, cls = "", ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function btn(label, cls = "") {
    const node = el("button", cls, label);
    node.type = "button";
    return node;
  }

  function makeBadge(tone, text) {
    return el("span", "badge " + tone, el("i"), text);
  }

  const DEFAULT_TOOLS = [
    {server: "product_inventory", name: "read_sku", domain: "content", risk: "read_draft", label: "读商品主数据"},
    {server: "product_inventory", name: "check_inventory", domain: "supply_chain", risk: "read_draft", label: "核查批次库存"},
    {server: "product_inventory", name: "list_alternative_batches", domain: "content", risk: "read_draft", label: "查替代可用批次"},
    {server: "product_inventory", name: "allocate_stock", domain: "supply_chain", risk: "high_risk", label: "跨仓调拨库存"},
    {server: "multimodal_kb", name: "list_material_history", domain: "content", risk: "read_draft", label: "查历史素材明细"},
    {server: "multimodal_kb", name: "load_presale_guidelines", domain: "content", risk: "read_draft", label: "加载预售合规规范"},
    {server: "multimodal_kb", name: "read_material_spec", domain: "content", risk: "read_draft", label: "读素材尺寸规格"},
    {server: "multimodal_kb", name: "inspect_material_format", domain: "content", risk: "read_draft", label: "校验素材文件格式"},
    {server: "customer_canvas", name: "save_canvas", domain: "content", risk: "reversible_write", label: "保存投放画布"},
    {server: "customer_canvas", name: "read_canvas", domain: "content", risk: "read_draft", label: "读取画布回执"},
    {server: "customer_canvas", name: "read_buyer_profile", domain: "content", risk: "read_draft", label: "读目标买家画像"},
    {server: "customer_canvas", name: "read_canvas_template", domain: "content", risk: "read_draft", label: "读画布版式模板"},
    {server: "external_platform", name: "adjust_ad_budget", domain: "advertising", risk: "high_risk", label: "调整广告组日预算"},
    {server: "external_platform", name: "read_ad_group", domain: "advertising", risk: "read_draft", label: "读广告组状态"},
    {server: "external_platform", name: "read_ad_delivery", domain: "advertising", risk: "read_draft", label: "读实时投放消耗"},
    {server: "external_platform", name: "read_platform_policy", domain: "advertising", risk: "read_draft", label: "读平台审核规则"},
  ];

  const SERVER_CN = {
    product_inventory: "商品与库存主数据",
    multimodal_kb: "多模态智库与素材",
    customer_canvas: "客户画像与画布资产",
    external_platform: "外部平台执行",
  };

  const DOMAIN_CN = {
    content: "内容域",
    advertising: "投放域",
    supply_chain: "供应链域",
  };

  const RISK_CN = {
    read_draft: "只读与草稿",
    reversible_write: "可回滚写操作",
    high_risk: "高风险写操作",
  };

  const RISK_TONE = {
    read_draft: "neutral",
    reversible_write: "info",
    high_risk: "warning",
  };

  const ENUM_CN = {
    sku: "商品 SKU", ad_group: "广告组", buyer: "买家", material: "素材资产", material_asset: "素材资产", canvas: "画布",
    content_pending: "待生成素材", inventory_pending: "待核查库存", inventory_available: "库存正常在售",
    inventory_frozen: "库存已冻结", stock_allocated: "已完成调拨", budget_pending: "待调整预算",
    budget_adjusted: "预算已调整", sku_loaded: "商品主数据已读", material_history_loaded: "历史素材已读",
    alternative_batches_found: "替代批次已查", presale_guidelines_loaded: "预售规范已加载",
    material_spec_loaded: "素材规格已读", format_checked: "格式已校验",
    canvas_saved: "画布已保存", canvas_loaded: "画布已读取", buyer_profile_loaded: "买家画像已读",
    buyer_linked: "买家已关联", template_pending: "待加载模板", platform_policy_pending: "待查平台规则",
    canvas_template_loaded: "画布模板已读", ad_group_loaded: "广告组已读",
    ad_delivery_loaded: "投放数据已读", platform_policy_loaded: "平台规则已读",
    content: "内容域", advertising: "投放域", supply_chain: "供应链域",
    on_sale: "在售", active: "投放中", approved: "已批准", denied: "已拒绝", rejected: "已驳回",
    reassess: "阻断重评", validated: "强校通过", allow: "放行", deny: "拦截",
    downgrade: "降级草稿", dispatch: "跨岗转派", escalate: "升级审批",
    clarify: "反问澄清", terminate: "终止调用", handover_to_master: "交主控转派",
    batch_unavailable: "批次已冻结不可用",
  };

  const PASSIVE_EDGES = [
    ["prompt", "router"],
    ["router", "neo4j"],
    ["neo4j", "prefix"],
    ["prompt", "tail"],
    ["prefix", "gate-profile"],
    ["gate-profile", "loop"],
    ["loop", "gate-approval"],
    ["gate-approval", "gate-precheck"],
    ["gate-precheck", "gate-gateway"],
    ["loop", "gate-gateway"],
    ["gate-profile", "boundary"],
    ["gate-gateway", "mcp"],
    ["mcp", "handle"],
    ["handle", "tail"],
    ["loop", "rule-engine"],
    ["rule-engine", "output"],
    ["mcp", "output"],
    ["output", "eventlog"],
  ];

  const ALL_NODES = [
    "prompt", "router", "neo4j", "prefix", "tail",
    "gate-profile", "loop", "gate-approval", "gate-precheck", "gate-gateway", "boundary",
    "mcp", "handle", "rule-engine", "output", "eventlog",
  ];

  const TRACE_NAMES = {
    composite: "跨岗复合请求",
    inventory_frozen: "库存冻结扩展",
    assistant_blocked: "助理前置早拦",
    stale_approval: "恢复前提变更",
    persistent_output: "输出降级草稿",
  };

  const SPEEDS = [1, 1.5, 0.75];

  const state = {
    report: null,
    fixtures: null,
    sources: {report: null, fixtures: null},
    loadErrors: {},
    playbook: "content_flow",
    whatif: {
      negative: true,
      ruleMode: "repair",
      approvalMode: "self_then_sup",
      staleBatch: false,
      retryWrite: true,
      crossSite: false,
      stockFrozen: true,
      guardCase: "assistant_budget",
    },
    frames: [],
    frameIndex: 0,
    playing: true,
    speedIdx: 0,
    rafId: 0,
    holdTimer: 0,
    trace: "composite",
    phase: "",
    replayIdx: 0,
  };

  function allToolsList() {
    if (!state.fixtures?.servers) return DEFAULT_TOOLS;
    const list = [];
    for (const [server, tools] of Object.entries(state.fixtures.servers)) {
      for (const tool of tools) {
        const fallback = DEFAULT_TOOLS.find((item) => item.name === tool.name);
        list.push({
          server,
          name: tool.name,
          domain: tool.domain,
          risk: tool.risk_level,
          label: fallback?.label || tool.name,
        });
      }
    }
    return list;
  }

  function makeBaseVisualState(overrides = {}) {
    return {
      actor: "投放员工 · STAFF-CAMPAIGN",
      prompt: "“给秋冬合成大衣出 3 套投放素材，不提竞品，合规后保存画布”",
      routerLine: "实体链接锁定 SKU-COAT-DEMO",
      routedPill: {text: "待路由", tone: ""},
      lockedTools: [],
      addedTools: [],
      handoverTools: [],
      prefixLocked: true,
      rebuilds: 0,
      profileChip: "内容域 Profile",
      toolsChip: "待挂载 Schema",
      toolsChipExpanded: false,
      prefixHash: "61e037f0…a200",
      hashTag: {text: "● 字节未变", rebuilt: false},
      prefixFlash: "",
      tailSlots: [
        {key: "免压锚点", val: "目标：出 3 套大衣素材 · 实体 SKU-COAT-DEMO", anchor: true, fresh: false},
        {key: "最近原话", val: "保留最近 K=3 轮员工对话上下文", anchor: false, fresh: false},
      ],
      gates: {
        profile: {pill: "待命", tone: "", desc: "调工具前先验写权限，无权限当场拦停不打扰主管", nodeState: ""},
        approval: {pill: "待命", tone: "", desc: "高危 interrupt 挂起，严禁发起人自审", nodeState: ""},
        precheck: {pill: "待命", tone: "", desc: "唤醒前重验批次版本与在售状态", nodeState: ""},
        gateway: {pill: "待命", tone: "", desc: "scoped Key + 白名单 + Agent 作用域 ∩ 员工 OBO", nodeState: ""},
      },
      activeDomain: "content",
      handoverDomain: "",
      loopPill: {text: "内容域", tone: "tone-blue"},
      loopActivity: "独立 Session 推理中，子 Agent 跑完即毁只返 JSON",
      boundary: {pill: "未触发", tone: "", desc: "不做权限判决，专管被拦后的转派 / 降级草稿 / 澄清 / 终止", nodeState: ""},
      mcp: {pill: "待调用", tone: "", budget: "500", budgetBump: false, writes: "0 次", readback: "—", nodeState: ""},
      handle: {pill: "空闲", tone: "", desc: "长明细落盘生成句柄，仅把摘要 + Schema + 2 条样本送进尾部", nodeState: ""},
      ruleEngine: {
        pill: "待送检",
        tone: "",
        nodeState: "",
        cards: [
          {st: "待生成", sub: "秋冬大衣主图", cls: ""},
          {st: "待生成", sub: "面料卖点卡", cls: ""},
          {st: "待生成", sub: "穿搭场景卡", cls: ""},
        ],
      },
      outputText: "等待流程推进…",
      outputState: "",
      logCount: 1,
      logText: "#001 固化四层任务配置快照（绝不回灌上下文）",
      nodeStates: {},
      ...overrides,
    };
  }

  // Build frame sequences for the 4 interactive playbooks
  function buildPlaybookFrames(playbookId) {
    const w = state.whatif;

    if (playbookId === "content_flow") {
      const frames = [];
      frames.push({
        short: "锁配置与路由",
        stage: "进入 & 路由",
        badgeTone: "info",
        from: "prompt",
        to: "neo4j",
        beamColor: "#165dff",
        packetText: "固化4层快照 + 实体链接",
        packetTone: "tone-blue",
        headline: "① 请求进入 Harness：先锁四层配置快照，Flash 路由到能力图谱",
        explain: "企业级红线（「成分以商品本体为准」）被设为不可覆盖字段；DeepSeek V4.1 Flash 完成唯一实体链接 SKU-COAT-DEMO，送入 Neo4j 筛工具。",
        takeaways: ["企业红线不可覆盖", "16 工具准备按边筛选"],
        apply(s) {
          s.actor = "投放员工 · STAFF-CAMPAIGN";
          s.prompt = "“给秋冬合成大衣出 3 套投放素材（金额与套数为演示假设）”";
          s.routerLine = "已锁定唯一实体 SKU-COAT-DEMO";
          s.routedPill = {text: "检索中…", tone: "tone-blue"};
          s.nodeStates = {prompt: "is-pass", router: "is-pass", neo4j: "is-focus"};
          s.logCount = 3;
          s.logText = "#003 entity_linked → SKU-COAT-DEMO";
        },
      });

      frames.push({
        short: "4工具锁入前缀",
        stage: "路由装配",
        badgeTone: "success",
        from: "neo4j",
        to: "prefix",
        beamColor: "#0d8a56",
        packetText: "仅挂 4 个原子工具 Schema",
        packetTone: "tone-green",
        headline: "② 能力图谱 16 筛 4 锁进前缀：保护大模型 KV Cache 命中率",
        explain: "按「实体 SKU + 状态待生成 + 内容域 Profile」仅点亮 4 盏绿灯（read_sku / list_material_history / save_canvas / read_canvas），其余 12 个工具不塞进前缀。",
        takeaways: ["工具裁剪 16 → 4", "前缀 Hash 锁定 0 重建"],
        apply(s) {
          s.lockedTools = ["read_sku", "list_material_history", "save_canvas", "read_canvas"];
          s.routedPill = {text: "筛出 4 / 16", tone: "tone-green"};
          s.toolsChip = "4 个原子工具 Schema";
          s.prefixHash = "61e037f0…a200";
          s.prefixFlash = "cache-hit-flash";
          s.nodeStates = {prompt: "is-pass", router: "is-pass", neo4j: "is-pass", prefix: "is-pass is-focus"};
          s.logCount = 5;
          s.logText = "#005 context_locked → 前缀 Hash 已锁定";
        },
      });

      frames.push({
        short: "32行长返回转句柄",
        stage: "拿到工具返回",
        badgeTone: "info",
        from: "mcp",
        to: "handle",
        beamColor: "#165dff",
        packetText: "32行历史素材 → 落盘句柄",
        packetTone: "tone-blue",
        headline: "③ 过网关读 MCP：32 行历史素材超阈值，自动卸载成临时句柄",
        explain: "哪怕是只读查询也必过闸 04 权限网关；返回的 32 行历史素材不直接塞爆窗口，而是落临时存储生成句柄，只把「摘要 + 2 条样本」追加到尾部。",
        takeaways: ["只读必过权限网关", "32 行压缩为句柄 + 2 样本"],
        apply(s) {
          s.prefixFlash = "";
          s.gates.profile = {pill: "放行只读", tone: "pass", desc: "read_sku / list_material_history 权限通过", nodeState: "is-pass"};
          s.gates.gateway = {pill: "交集放行", tone: "pass", desc: "Agent 作用域 ∩ STAFF-CAMPAIGN 站点一致", nodeState: "is-pass"};
          s.mcp.pill = "返回 32 行";
          s.mcp.tone = "tone-blue";
          s.mcp.nodeState = "is-pass";
          s.handle = {
            pill: "hdl_mat_32",
            tone: "tone-blue",
            desc: "已落盘 32 行历史素材，仅向尾部注入摘要 + 2 条样本，支持按需分页",
            nodeState: "is-pass is-focus",
          };
          s.tailSlots = [
            {key: "免压锚点", val: "目标：出 3 套大衣素材 · 实体 SKU-COAT-DEMO", anchor: true, fresh: false},
            {key: "本体事实", val: "羊毛 30% / 聚酯纤维 70%（在售）", anchor: false, fresh: true},
            {key: "句柄摘要", val: "hdl_mat_32（共 32 行，附 2 条样本）", anchor: false, fresh: true},
          ];
          s.nodeStates = {
            prompt: "is-pass", router: "is-pass", neo4j: "is-pass", prefix: "is-pass",
            loop: "is-pass", mcp: "is-pass", handle: "is-pass is-focus", tail: "is-focus",
          };
          s.logCount = 10;
          s.logText = "#010 tool_result_handle → 32 行转句柄落盘";
        },
      });

      if (w.negative) {
        frames.push({
          short: "追问不破前缀缓存",
          stage: "上下文治理",
          badgeTone: "success",
          from: "prompt",
          to: "tail",
          beamColor: "#0d8a56",
          packetText: "追加「不要提某竞品」→ 尾部锚点",
          packetTone: "tone-green",
          headline: "④ 员工中途追问「不要提某竞品」：只改尾部免压锚点，前缀零重建！",
          explain: "传统做法把新约束拼进 System Prompt 导致整段 KV 缓存失效；Harness 严守前缀纪律，把否定约束写入尾部「免压锚点」槽位，前缀字节纹丝不动。",
          takeaways: ["前缀重建 0 次", "免压锚点防多轮遗忘"],
          apply(s) {
            s.prompt = "追问补充：“对了，文案里千万不要提某竞品！”";
            s.prefixFlash = "cache-hit-flash";
            s.hashTag = {text: "● 命中缓存 (0 重建)", rebuilt: false};
            s.tailSlots = [
              {key: "免压锚点", val: "SKU-COAT-DEMO｜禁提：某竞品（免压缩）", anchor: true, fresh: true},
              {key: "本体事实", val: "羊毛 30% / 聚酯纤维 70%（在售）", anchor: false, fresh: false},
              {key: "句柄摘要", val: "hdl_mat_32（共 32 行，附 2 条样本）", anchor: false, fresh: false},
            ];
            s.nodeStates = {
              prompt: "is-focus", prefix: "is-pass", tail: "is-pass is-focus",
            };
            s.logCount = 12;
            s.logText = "#012 context_updated → 仅更新尾部免压锚点，前缀 Hash 未变";
          },
        });
      }

      if (w.ruleMode === "repair") {
        frames.push({
          short: "⑥ 抓出第2套漏标",
          stage: "输出前拦截",
          badgeTone: "danger",
          from: "loop",
          to: "rule-engine",
          beamColor: "#c81e3a",
          packetText: "3套初稿送检 → #2 缺合规标签",
          packetTone: "tone-danger",
          headline: "⑤ 独立子系统 ⑥ 输出拦截引擎终检：当场抓出第 2 套漏「成分已标注」",
          explain: "⑥ 由灰度评测规则演化而来，独立于 Agent 运行。核对发现素材 #1、#3 合规，但素材 #2 漏掉必填合规标签，立即拦截不放行写库！",
          takeaways: ["一次达成率 80% 痛点拦截", "精准定位违规单套 #2"],
          apply(s) {
            s.prefixFlash = "";
            s.loopActivity = "已生成 3 套大衣初稿，送交 ⑥ 输出拦截规则引擎终检";
            s.ruleEngine = {
              pill: "拦截 #2 违规",
              tone: "tone-red",
              nodeState: "is-block is-focus",
              cards: [
                {st: "✓ 初检通过", sub: "成分与标签齐全", cls: "st-ok"},
                {st: "✕ 缺必填标签", sub: "漏「成分已标注」", cls: "st-bad"},
                {st: "✓ 初检通过", sub: "成分与标签齐全", cls: "st-ok"},
              ],
            };
            s.nodeStates = {loop: "is-pass", "rule-engine": "is-block is-focus"};
            s.logCount = 16;
            s.logText = "#016 output_intercepted → 第 2 套触发 COMPLIANCE_LABEL_MISSING";
          },
        });

        frames.push({
          short: "仅局部重跑第2套",
          stage: "局部重生成",
          badgeTone: "info",
          from: "rule-engine",
          to: "loop",
          beamColor: "#165dff",
          packetText: "打回错误码 → 仅重做素材 #2",
          packetTone: "tone-blue",
          headline: "⑥ 精准局部重做：保留 #1 和 #3 指纹不动，仅打回 Loop 重跑素材 #2",
          explain: "结构化违规原因追加到尾部，内容域 Loop 只重跑第 2 套（三套调用次数 1 / 2 / 1），二检全部通过，将整体交付准确率从 80% 抬升至 90%+。",
          takeaways: ["各套生成次数 1 / 2 / 1", "#1 #3 指纹零浪费"],
          apply(s) {
            s.loopActivity = "按 ⑥ 结构化错误码局部重做素材 #2，#1 与 #3 保持原指纹";
            s.tailSlots = [
              ...s.tailSlots.slice(0, 2),
              {key: "⑥ 打回修正", val: "仅重生成 #2：补齐标签「成分已标注」", anchor: false, fresh: true},
            ];
            s.ruleEngine = {
              pill: "二检全通过",
              tone: "tone-green",
              nodeState: "is-pass",
              cards: [
                {st: "✓ 保持原稿", sub: "调用 1 次", cls: "st-ok"},
                {st: "✓ 修订通过", sub: "局部重做 (调用 2 次)", cls: "st-fixing"},
                {st: "✓ 保持原稿", sub: "调用 1 次", cls: "st-ok"},
              ],
            };
            s.nodeStates = {loop: "is-focus", tail: "is-focus", "rule-engine": "is-pass"};
            s.logCount = 18;
            s.logText = "#018 agent_loop_regenerated → 素材 #2 修订后终检放行";
          },
        });

        frames.push({
          short: "写画布并回读交付",
          stage: "提交 & 回读",
          badgeTone: "success",
          from: "rule-engine",
          to: "output",
          beamColor: "#0d8a56",
          packetText: "save_canvas 写库 + 回读一致",
          packetTone: "tone-green",
          headline: "⑦ 过权限网关写入画布并回读核对：3 套合规素材正式交付",
          explain: "save_canvas 为可回滚写操作，经闸 04 权限网关核验 OBO 交集后落库，并立即调用 read_canvas 回读比对一致，全程前缀 0 重建。",
          takeaways: ["写后必回读核验", "事件日志只追加不回灌"],
          apply(s) {
            s.ruleEngine.cards[1] = {st: "✓ 终检通过", sub: "调用 2 次 · 已补标", cls: "st-ok"};
            s.gates.gateway = {pill: "写画布放行", tone: "pass", desc: "canvas:write 满足 Agent ∩ OBO 交集", nodeState: "is-pass"};
            s.mcp = {pill: "画布已落库", tone: "tone-green", budget: "500", budgetBump: false, writes: "1 次", readback: "一致 ✓", nodeState: "is-pass"};
            s.outputText = "✅ 3 套大衣合规素材已存画布并回读一致（生成调用 1/2/1）";
            s.outputState = "is-pass is-focus";
            s.nodeStates = {"rule-engine": "is-pass", mcp: "is-pass", output: "is-pass is-focus", eventlog: "is-pass"};
            s.logCount = 22;
            s.logText = "#022 readback_match → 画布回读与预期 100% 一致";
          },
        });
      } else if (w.ruleMode === "persistent") {
        frames.push({
          short: "连续2轮违规达上限",
          stage: "输出前拦截",
          badgeTone: "danger",
          from: "loop",
          to: "rule-engine",
          beamColor: "#c81e3a",
          packetText: "重跑 2/2 轮仍含违禁词「永久保暖」",
          packetTone: "tone-danger",
          headline: "⑤ ⑥ 连续 2 轮抓出违禁词「永久保暖」：触达重生成上限 (2/2)，拒绝死循环",
          explain: "若模型在局部重生成 2 轮后仍无法消除违禁词，⑥ 硬性熔断循环，严禁无休止烧 Token 或带病写入线上画布。",
          takeaways: ["硬上限 2/2 轮防死循环", "严禁带病写库"],
          apply(s) {
            s.prefixFlash = "";
            s.loopActivity = "局部重生成已达上限 2 / 2 轮，仍命中企业红线违禁词";
            s.ruleEngine = {
              pill: "超上限熔断 2/2",
              tone: "tone-red",
              nodeState: "is-block is-focus",
              cards: [
                {st: "✓ 初检通过", sub: "合规", cls: "st-ok"},
                {st: "✕ 违禁词未消", sub: "2 轮仍含「永久保暖」", cls: "st-bad"},
                {st: "✓ 初检通过", sub: "合规", cls: "st-ok"},
              ],
            };
            s.nodeStates = {loop: "is-warn", "rule-engine": "is-block is-focus"};
            s.logCount = 17;
            s.logText = "#017 manual_review → 重生成达 2/2 上限，触发降级";
          },
        });

        frames.push({
          short: "拦停写库转人工草稿",
          stage: "善后降级",
          badgeTone: "warning",
          from: "rule-engine",
          to: "boundary",
          beamColor: "#d97706",
          packetText: "拦停 save_canvas → 降级人工草稿",
          packetTone: "tone-amber",
          headline: "⑥ 边界 Agent 介入善后：拦停画布写入（写库 0 次），打包违规原因转人工复核",
          explain: "canvas_withheld 确保脏数据零落库；边界 Agent 将已通过的 #1、#3 与带错误高亮的 #2 打包为草稿卡交给员工手动微调。",
          takeaways: ["画布真实写入 0 次", "边界 Agent 柔性降级草稿"],
          apply(s) {
            s.boundary = {
              pill: "降级草稿",
              tone: "tone-amber",
              desc: "已拦停 save_canvas 写库，生成带违规标注的人工复核草稿包",
              nodeState: "is-warn is-focus",
            };
            s.ruleEngine.cards[1] = {st: "⚠ 待人工改词", sub: "草稿态（未入正式库）", cls: "st-draft"};
            s.mcp.writes = "0 次";
            s.mcp.readback = "已拦停";
            s.outputText = "⚠️ 已降级为人工复核草稿（附错误定位），线上画布零污染";
            s.outputState = "is-warn is-focus";
            s.nodeStates = {"rule-engine": "is-warn", boundary: "is-warn is-focus", output: "is-warn"};
            s.logCount = 19;
            s.logText = "#019 canvas_withheld → 线上画布未写入，已交付草稿包";
          },
        });
      } else {
        frames.push({
          short: "⑥ 一次全过写库",
          stage: "终检 & 提交",
          badgeTone: "success",
          from: "loop",
          to: "output",
          beamColor: "#0d8a56",
          packetText: "3套一次全过 → 写画布并回读",
          packetTone: "tone-green",
          headline: "⑤ 3 套素材一次通过 ⑥ 终检：直接过权限网关落库并回读一致",
          explain: "当 3 套初稿全部满足商品本体成分、必填合规标签与否定约束时，零重跑直接过网关写入画布（各套生成调用 1 / 1 / 1）。",
          takeaways: ["生成调用 1 / 1 / 1", "零打回极速交付"],
          apply(s) {
            s.prefixFlash = "";
            s.ruleEngine = {
              pill: "一次全过",
              tone: "tone-green",
              nodeState: "is-pass",
              cards: [
                {st: "✓ 一次通过", sub: "调用 1 次", cls: "st-ok"},
                {st: "✓ 一次通过", sub: "调用 1 次", cls: "st-ok"},
                {st: "✓ 一次通过", sub: "调用 1 次", cls: "st-ok"},
              ],
            };
            s.mcp = {pill: "画布已落库", tone: "tone-green", budget: "500", budgetBump: false, writes: "1 次", readback: "一致 ✓", nodeState: "is-pass"};
            s.outputText = "✅ 3 套素材一次过检写库并回读一致（调用 1/1/1）";
            s.outputState = "is-pass is-focus";
            s.nodeStates = {loop: "is-pass", "rule-engine": "is-pass", mcp: "is-pass", output: "is-pass is-focus"};
            s.logCount = 18;
            s.logText = "#018 readback_match → 画布写入与回读一致";
          },
        });
      }
      return frames;
    }

    if (playbookId === "budget_flow") {
      const actorLabel = w.crossSite ? "异站员工 · STAFF-OTHER-SITE" : "投放员工 · STAFF-CAMPAIGN";
      const frames = [];

      frames.push({
        short: "切投放域挂3工具",
        stage: "路由 & 闸01",
        badgeTone: "info",
        from: "prompt",
        to: "gate-profile",
        beamColor: "#165dff",
        packetText: "日预算 500 → 1200 (high_risk)",
        packetTone: "tone-blue",
        headline: "① 投放域子任务启动：挂载 3 个投放原子工具，过闸 01 Profile 写权限初检",
        explain: "主控派发至投放增长域（新子任务独立前缀 Hash），筛出 adjust_ad_budget 等 3 个工具；发起人具备 ads:write 角色权限，闸 01 放行。",
        takeaways: ["独立投放域 Profile", "识别为高风险写操作"],
        apply(s) {
          s.actor = actorLabel;
          s.prompt = "“将大衣广告组 AD-GROUP-DEMO 日预算从 500 调到 1200（演示假设）”";
          s.routerLine = "锁定广告组 AD-GROUP-DEMO（当前日预算 500）";
          s.lockedTools = ["adjust_ad_budget", "read_ad_group", "read_ad_delivery"];
          s.routedPill = {text: "筛出 3 / 16", tone: "tone-green"};
          s.profileChip = "投放域 Profile";
          s.toolsChip = "3 个投放工具 Schema";
          s.prefixHash = "94b8c12e…f091";
          s.activeDomain = "advertising";
          s.loopPill = {text: "投放域", tone: "tone-blue"};
          s.loopActivity = "准备调用 adjust_ad_budget(1200)，命中 high_risk 高危分级";
          s.tailSlots = [
            {key: "免压锚点", val: "目标：AD-GROUP-DEMO 日预算 500 → 1200（演示假设）", anchor: true, fresh: true},
            {key: "关联批次", val: "BATCH-COAT-DEMO (version=1, 在售)", anchor: false, fresh: false},
          ];
          s.gates.profile = {pill: "具备写权限", tone: "pass", desc: "角色含 ads:write，通过前置初检", nodeState: "is-pass is-focus"};
          s.nodeStates = {prompt: "is-pass", neo4j: "is-pass", prefix: "is-pass", "gate-profile": "is-pass is-focus", loop: "is-focus"};
          s.logCount = 4;
          s.logText = "#004 risk_classified → adjust_ad_budget 判定为 high_risk";
        },
      });

      if (w.crossSite) {
        frames.push({
          short: "网关OBO异站硬拦截",
          stage: "闸04 站点隔离",
          badgeTone: "danger",
          from: "loop",
          to: "gate-gateway",
          beamColor: "#c81e3a",
          packetText: "demo_other_shop ≠ demo_shop",
          packetTone: "tone-danger",
          headline: "② 闸 04 权限网关当场硬拦截：虽然角色有调预算权，但 OBO 站点不匹配！",
          explain: "异站员工能过闸 01 角色粗筛，但在读广告组或执行前必过闸 04：Agent 作用域 ∩ 员工 OBO 发现员工所属站点与商品站点无交集，当场阻断！",
          takeaways: ["Agent ∩ 员工 OBO 站点隔离", "预算保持 500 / 写库 0 次"],
          apply(s) {
            s.gates.gateway = {
              pill: "OBO 站点拦截",
              tone: "block",
              desc: "员工站点 demo_other_shop 与广告组 demo_shop 交集为空！",
              nodeState: "is-block is-focus",
            };
            s.boundary = {
              pill: "终止越权调用",
              tone: "tone-red",
              desc: "跨站点越权请求已终止并记录审计轨迹，提示切换本站授权人员",
              nodeState: "is-warn",
            };
            s.outputText = "🛑 已被权限网关 OBO 站点隔离硬拦截（写库 0 次，预算仍为 500）";
            s.outputState = "is-block";
            s.nodeStates = {"gate-profile": "is-pass", "gate-gateway": "is-block is-focus", boundary: "is-warn", output: "is-block"};
            s.logCount = 7;
            s.logText = "#007 gateway_check → deny (obo_site_mismatch)";
          },
        });
        return frames;
      }

      frames.push({
        short: "interrupt挂起禁自审",
        stage: "闸02 审批挂起",
        badgeTone: w.approvalMode === "self_only" ? "danger" : "warning",
        from: "loop",
        to: "gate-approval",
        beamColor: w.approvalMode === "self_only" ? "#c81e3a" : "#d97706",
        packetText: w.approvalMode === "self_only" ? "发起人尝试自审 → 拒绝！" : "Checkpointer 挂起 + 拦自审",
        packetTone: w.approvalMode === "self_only" ? "tone-danger" : "tone-amber",
        headline: w.approvalMode === "self_only"
          ? "② Approval Gate 严禁自审：发起人 STAFF-CAMPAIGN 尝试点同意被当场拒绝！"
          : "② LangGraph interrupt 挂起存盘：发起人先试自审被拒，必须等独立主管审批",
        explain: "执行现场写入 Checkpointer 持久化；Approval Gate 强制校验 approver ≠ initiator，发起人自己点批准直接返回 self_approval_forbidden。",
        takeaways: ["Checkpointer 保存现场", "代码级硬禁发起人自审"],
        apply(s) {
          s.loopActivity = "Thread 已 interrupt 挂起持久化，释放推理资源等待审批回调";
          s.gates.approval = w.approvalMode === "self_only"
            ? {pill: "自审已拒绝", tone: "block", desc: "approver == STAFF-CAMPAIGN，触发防自审红线！", nodeState: "is-block is-focus"}
            : {pill: "自审被拒→待主管", tone: "warn", desc: "已拦停本人自审，等待独立主管 SUPERVISOR-ADS", nodeState: "is-warn is-focus"};
          s.nodeStates = {"gate-profile": "is-pass", loop: "is-warn", "gate-approval": s.gates.approval.nodeState};
          if (w.approvalMode === "self_only") {
            s.outputText = "⏸ 仍处挂起态：本人自审无效，外部预算未发生任何改动（写库 0 次）";
            s.outputState = "is-warn";
          }
          s.logCount = 8;
          s.logText = "#008 approval_decision → denied (self_approval_forbidden)";
        },
      });

      if (w.approvalMode === "self_only") return frames;

      if (w.approvalMode === "rejected") {
        frames.push({
          short: "主管驳回转降级草稿",
          stage: "审批驳回",
          badgeTone: "warning",
          from: "gate-approval",
          to: "boundary",
          beamColor: "#d97706",
          packetText: "主管驳回 → 边界 Agent 善后",
          packetTone: "tone-amber",
          headline: "③ 独立主管驳回预算上调：边界 Agent 接手生成降级投放草稿，外部零写入",
          explain: "SUPERVISOR-ADS 驳回申请后，不唤醒写库节点，直接交边界 Agent 生成保守预算建议卡供员工重新确认。",
          takeaways: ["驳回零副作用", "边界 Agent 接管善后"],
          apply(s) {
            s.gates.approval = {pill: "主管已驳回", tone: "block", desc: "SUPERVISOR-ADS 驳回本次调高申请", nodeState: "is-block"};
            s.boundary = {pill: "降级预算草稿", tone: "tone-amber", desc: "已保留原预算 500，输出阶梯测试草稿建议", nodeState: "is-warn is-focus"};
            s.outputText = "⚠️ 主管驳回：线上日预算保持 500（写库 0 次），已生成替代草稿";
            s.outputState = "is-warn is-focus";
            s.nodeStates = {"gate-approval": "is-block", boundary: "is-warn is-focus", output: "is-warn"};
            s.logCount = 10;
            s.logText = "#010 boundary_decision → downgrade (预算维持 500)";
          },
        });
        return frames;
      }

      if (w.staleBatch) {
        frames.push({
          short: "批次已改版阻断恢复",
          stage: "闸03 恢复强校",
          badgeTone: "danger",
          from: "gate-approval",
          to: "gate-precheck",
          beamColor: "#c81e3a",
          packetText: "主管已批，但批次 v1→v2 已冻结！",
          packetTone: "tone-danger",
          headline: "③ 恢复前强校立大功！审批挂起期间大衣批次被冻结（v1→v2），当场阻断盲目写入！",
          explain: "就算独立主管点了同意，唤醒线程前闸 03 也会重查实时状态：发现 BATCH-COAT-DEMO 已变为 inventory_frozen，立即阻断调高预算，防止钱花在断货商品上！",
          takeaways: ["防「审批空窗期」脏写", "预算保持 500 / 写库 0 次"],
          apply(s) {
            s.gates.approval = {pill: "主管已批准", tone: "pass", desc: "SUPERVISOR-ADS 批准通过", nodeState: "is-pass"};
            s.gates.precheck = {
              pill: "前提已变阻断!",
              tone: "block",
              desc: "批次版本 1→2 且状态变为已冻结，触发 reassess 阻断执行",
              nodeState: "is-block is-focus",
            };
            s.boundary = {
              pill: "重评 / 澄清",
              tone: "tone-amber",
              desc: "已拦停过时审批单执行，通知员工先处理库存冻结再重提预算",
              nodeState: "is-warn",
            };
            s.outputText = "🛑 恢复前强校阻断：库存已在挂起期冻结，预算维持 500（真实写库 0 次）";
            s.outputState = "is-block is-focus";
            s.nodeStates = {"gate-approval": "is-pass", "gate-precheck": "is-block is-focus", boundary: "is-warn", output: "is-block"};
            s.logCount = 12;
            s.logText = "#012 approval_resume_check → reassess (batch_unavailable)";
          },
        });
        return frames;
      }

      frames.push({
        short: "主管批准+强校+网关",
        stage: "闸03 & 闸04",
        badgeTone: "success",
        from: "gate-approval",
        to: "gate-gateway",
        beamColor: "#0d8a56",
        packetText: "主管批准 → 批次v1在售 → 网关交集放行",
        packetTone: "tone-green",
        headline: "③ 独立主管批准 → 闸 03 恢复前强校批次仍在售 → 闸 04 权限网关核验交集放行",
        explain: "SUPERVISOR-ADS 批准唤醒线程；闸 03 核对批次仍是 v1 在售、广告组 active；闸 04 核验 scoped Key 与 Agent ∩ OBO 站点权限全部通过。",
        takeaways: ["三道闸门接力校验", "准备带幂等键写外部平台"],
        apply(s) {
          s.gates.approval = {pill: "主管已批准", tone: "pass", desc: "SUPERVISOR-ADS 独立审批通过", nodeState: "is-pass"};
          s.gates.precheck = {pill: "强校通过", tone: "pass", desc: "批次 v1 在售且广告组 active 未变", nodeState: "is-pass"};
          s.gates.gateway = {pill: "交集放行", tone: "pass", desc: "ads:write + demo_shop 交集校验通过", nodeState: "is-pass is-focus"};
          s.nodeStates = {"gate-profile": "is-pass", "gate-approval": "is-pass", "gate-precheck": "is-pass", "gate-gateway": "is-pass is-focus"};
          s.logCount = 11;
          s.logText = "#011 gateway_check → allow (adjust_ad_budget)";
        },
      });

      frames.push({
        short: w.retryWrite ? "幂等重试仅写1次+回读" : "幂等写库+平台回读",
        stage: "提交 & 回读",
        badgeTone: "success",
        from: "gate-gateway",
        to: "mcp",
        beamColor: "#0d8a56",
        packetText: w.retryWrite ? "超时重试命中幂等键 → 仅写1次!" : "预算 500→1200 + 回读一致",
        packetTone: "tone-green",
        headline: w.retryWrite
          ? "④ 模拟网络抖动超时重试：幂等键命中已有回执（不会连扣两次！），平台回读 1200 一致"
          : "④ 外部平台写入并强制回读核对：日预算 500 → 1200 生效且回读一致",
        explain: w.retryWrite
          ? "携带确定性幂等键发起第 2 次重试时，MCP 账本直接返回首次成功回执（deduplicated=true，真实写库仅 1 次），随后 read_ad_group 回读确认预算为 1200。"
          : "写入完成后不轻信 HTTP 200，立即调用 read_ad_group 独立回读平台账本，确认实际生效预算等于 1200 后才向员工报成功。",
        takeaways: [w.retryWrite ? "重试去重：真实写入仍为 1 次" : "真实写入 1 次", "回读核对 500 → 1200 一致"],
        apply(s) {
          s.gates.approval.nodeState = "is-pass";
          s.gates.precheck.nodeState = "is-pass";
          s.gates.gateway.nodeState = "is-pass";
          s.mcp = {
            pill: w.retryWrite ? "幂等去重命中" : "写入并回读完成",
            tone: "tone-green",
            budget: "1200",
            budgetBump: true,
            writes: "1 次",
            readback: "1200 一致 ✓",
            nodeState: "is-pass is-focus",
          };
          s.outputText = w.retryWrite
            ? "✅ 日预算已调至 1200（含超时重试幂等去重，实际写库仅 1 次，回读一致）"
            : "✅ 日预算已从 500 调至 1200，平台回读核对一致（演示假设）";
          s.outputState = "is-pass is-focus";
          s.nodeStates = {"gate-gateway": "is-pass", mcp: "is-pass is-focus", output: "is-pass", eventlog: "is-pass"};
          s.logCount = w.retryWrite ? 15 : 14;
          s.logText = w.retryWrite
            ? "#015 mcp_write_receipt (deduplicated=true) + readback_match"
            : "#014 readback_match → 平台实际日预算 1200";
        },
      });
      return frames;
    }

    if (playbookId === "stock_flow") {
      const frames = [];
      frames.push({
        short: "初始仅锁2个工具",
        stage: "进入 & 路由",
        badgeTone: "info",
        from: "prompt",
        to: "prefix",
        beamColor: "#165dff",
        packetText: "初始挂载 read_sku + check_inventory",
        packetTone: "tone-blue",
        headline: "① 内容岗开场核查大衣库存：能力图谱按初始状态仅挂载 2 个只读工具入前缀",
        explain: "任务初始状态为 inventory_pending，Neo4j 不会把预售规范或跨仓调拨工具提前塞进上下文，初始仅点亮 2 盏绿灯，前缀轻量干净。",
        takeaways: ["按当前状态最小化挂载 (2/16)", "前缀首次锁定"],
        apply(s) {
          s.actor = "投放员工 · STAFF-CAMPAIGN";
          s.prompt = "“准备推秋冬合成大衣，先帮我核查一下主推批次库存状态”";
          s.routerLine = "锁定 SKU-COAT-DEMO / BATCH-COAT-DEMO";
          s.lockedTools = ["read_sku", "check_inventory"];
          s.routedPill = {text: "初始筛出 2", tone: "tone-green"};
          s.toolsChip = "2 个初始工具 Schema";
          s.prefixHash = "3b7a91d4…c110";
          s.tailSlots = [
            {key: "免压锚点", val: "目标：核查 BATCH-COAT-DEMO 库存并准备预热", anchor: true, fresh: false},
          ];
          s.nodeStates = {prompt: "is-pass", router: "is-pass", neo4j: "is-pass", prefix: "is-pass is-focus"};
          s.logCount = 5;
          s.logText = "#005 context_locked → 初始挂载 2 个原子工具";
        },
      });

      if (!w.stockFrozen) {
        frames.push({
          short: "库存正常零重建",
          stage: "拿到返回 & 完成",
          badgeTone: "success",
          from: "mcp",
          to: "output",
          beamColor: "#0d8a56",
          packetText: "inventory_available → 无需扩边",
          packetTone: "tone-green",
          headline: "② MCP 返回库存正常在售：不触发图谱沿边扩展，前缀 0 重建直接完成核查",
          explain: "当 check_inventory 返回 inventory_available 时，原有工具集已足够，前缀缓存保持 0 次重建，直接输出可正常排期结论。",
          takeaways: ["前缀重建 0 次", "无多余工具注入"],
          apply(s) {
            s.gates.gateway = {pill: "只读放行", tone: "pass", desc: "inventory:read 校验通过", nodeState: "is-pass"};
            s.mcp = {pill: "库存正常在售", tone: "tone-green", budget: "500", budgetBump: false, writes: "0 次", readback: "在售 ✓", nodeState: "is-pass"};
            s.outputText = "✅ 批次 BATCH-COAT-DEMO 库存正常在售，前缀 0 重建直接放行排期";
            s.outputState = "is-pass is-focus";
            s.nodeStates = {prefix: "is-pass", mcp: "is-pass", output: "is-pass is-focus"};
            s.logCount = 8;
            s.logText = "#008 mcp_read → state=inventory_available（无需补挂）";
          },
        });
        return frames;
      }

      frames.push({
        short: "发现批次库存已冻结",
        stage: "状态跃迁",
        badgeTone: "warning",
        from: "mcp",
        to: "neo4j",
        beamColor: "#d97706",
        packetText: "返回 inventory_frozen → 触发沿边检索!",
        packetTone: "tone-amber",
        headline: "② 意外出现了！MCP 返回主推批次「库存已冻结」，状态跃迁触发 Neo4j 沿边检索",
        explain: "check_inventory 产出状态变为 inventory_frozen。Harness 捕获状态边变化，自动回查能力图谱 1～2 跳可达的新工具，而不是把全部 16 个工具乱塞进来。",
        takeaways: ["运行时状态驱动路由", "沿边 1～2 跳受控扩展"],
        apply(s) {
          s.gates.gateway = {pill: "只读放行", tone: "pass", desc: "check_inventory 网关通过", nodeState: "is-pass"};
          s.mcp = {pill: "返回：库存已冻结!", tone: "tone-amber", budget: "500", budgetBump: false, writes: "0 次", readback: "frozen", nodeState: "is-warn"};
          s.routedPill = {text: "沿边扩展中…", tone: "tone-amber"};
          s.tailSlots.push({key: "状态突变", val: "BATCH-COAT-DEMO → inventory_frozen", anchor: false, fresh: true});
          s.nodeStates = {mcp: "is-warn", neo4j: "is-warn is-focus", tail: "is-focus"};
          s.logCount = 9;
          s.logText = "#009 capability_expansion → 状态变为 inventory_frozen";
        },
      });

      frames.push({
        short: "补挂2蓝灯+重建前缀1次",
        stage: "受控重建前缀",
        badgeTone: "info",
        from: "neo4j",
        to: "prefix",
        beamColor: "#165dff",
        packetText: "+2 本域只读工具 (重建 1 次) + 1 橙灯待转派",
        packetTone: "tone-blue",
        headline: "③ 图谱点亮 2 蓝 1 橙：本域补挂 2 个预售/替代批次工具（受控重建前缀 1 次）",
        explain: "同属内容域可读的 list_alternative_batches 与 load_presale_guidelines（蓝灯）补挂入前缀，受控触发唯一 1 次前缀重建；而跨供应链域高危写工具 allocate_stock（橙灯）严禁直接塞给内容域！",
        takeaways: ["补挂 2 工具 / 前缀重建 1 次", "跨域高危写工具不入本域前缀"],
        apply(s) {
          s.addedTools = ["list_alternative_batches", "load_presale_guidelines"];
          s.handoverTools = ["allocate_stock"];
          s.routedPill = {text: "2锁+2补+1转", tone: "tone-blue"};
          s.rebuilds = 1;
          s.toolsChip = "4 个工具 (含补挂 2 个)";
          s.toolsChipExpanded = true;
          s.prefixHash = "e82f40a1…77d9";
          s.hashTag = {text: "↻ 受控重建 1 次", rebuilt: true};
          s.prefixFlash = "cache-rebuild-flash";
          s.nodeStates = {neo4j: "is-pass", prefix: "is-warn is-focus"};
          s.logCount = 11;
          s.logText = "#011 context_rebuilt → 补挂 2 工具，prefix_rebuild_count=1";
        },
      });

      frames.push({
        short: "查妥替代批次+跨域转派",
        stage: "跨岗协同交付",
        badgeTone: "success",
        from: "loop",
        to: "boundary",
        beamColor: "#d97706",
        packetText: "预售方案就绪 + allocate_stock 交主控转派供应链域",
        packetTone: "tone-amber",
        headline: "④ 内容域用新工具查出替代批次与预售规范；跨仓调拨交主控安全转派给供应链域",
        explain: "内容域自主查到可用替代批次 BATCH-COAT-ALT 并加载预售话术；同时将 allocate_stock（橙灯）作为结构化跨岗建议上交主控，点亮供应链库存域接力处理！",
        takeaways: ["本域查出替代批次与预售规范", "跨域调拨安全转派供应链岗"],
        apply(s) {
          s.prefixFlash = "";
          s.handoverDomain = "supply_chain";
          s.loopActivity = "已查得替代批次 BATCH-COAT-ALT 与预售规范，生成跨域调拨转派单";
          s.boundary = {
            pill: "转派供应链域",
            tone: "tone-amber",
            desc: "allocate_stock 属供应链高危写权限，已交主控转派 supply_chain 域主处理",
            nodeState: "is-warn is-focus",
          };
          s.outputText = "✅ 已输出替代批次 BATCH-COAT-ALT 预售方案 + 供应链跨仓调拨转派单";
          s.outputState = "is-pass is-focus";
          s.nodeStates = {loop: "is-pass", boundary: "is-warn is-focus", output: "is-pass is-focus"};
          s.logCount = 16;
          s.logText = "#016 handover_to_master → allocate_stock 转派供应链域";
        },
      });
      return frames;
    }

    // Playbook 4: guard_flow (Profile Gate 01 vs Gateway Gate 04 comparison)
    const frames = [];
    if (w.guardCase === "assistant_budget") {
      frames.push({
        short: "只读助理提调预算",
        stage: "请求进入",
        badgeTone: "info",
        from: "prompt",
        to: "gate-profile",
        beamColor: "#165dff",
        packetText: "只读助理请求调预算 500→1200",
        packetTone: "tone-blue",
        headline: "① 只读助理尝试高危写操作：请求将广告组日预算调高至 1200",
        explain: "员工身份为 STAFF-ASSISTANT（仅绑只读助理角色，无 ads:write 写权限）。路由阶段能力图谱就已过滤掉写工具，请求来到第一道闸门 Profile 前置检查。",
        takeaways: ["身份：只读助理", "图谱已预筛掉高危写工具"],
        apply(s) {
          s.actor = "只读助理 · STAFF-ASSISTANT";
          s.prompt = "“帮我把大衣广告组 AD-GROUP-DEMO 日预算直接调到 1200（演示假设）”";
          s.lockedTools = ["read_ad_group", "read_ad_delivery"];
          s.routedPill = {text: "仅挂 2 只读", tone: "tone-amber"};
          s.profileChip = "投放域 Profile (受限)";
          s.toolsChip = "2 个只读工具 Schema";
          s.activeDomain = "advertising";
          s.loopPill = {text: "投放域", tone: "tone-blue"};
          s.nodeStates = {prompt: "is-pass", neo4j: "is-pass", "gate-profile": "is-focus"};
          s.logCount = 4;
          s.logText = "#004 atomic_tools_routed → 写工具未挂载，进入闸 01 检查";
        },
      });

      frames.push({
        short: "闸01当场早拦零打扰",
        stage: "闸01 早拦降级",
        badgeTone: "danger",
        from: "gate-profile",
        to: "boundary",
        beamColor: "#c81e3a",
        packetText: "缺写权限早拦 → 审批挂起 0 次 → 转草稿",
        packetTone: "tone-danger",
        headline: "② 闸 01 Profile 当场早拦！根本不进 Approval Gate（0 次审批打扰），直接降级预算草稿",
        explain: "如果靠审批兜底，无权助理每天会给投放主管发满垃圾审批单！闸 01 在进审批舱前当场拦停（approval_count = 0），交边界 Agent 降级成预算申请草稿卡。",
        takeaways: ["主管审批打扰 0 次", "省掉无效推理与挂起开销"],
        apply(s) {
          s.gates.profile = {
            pill: "前置早拦!",
            tone: "block",
            desc: "缺少 ads:write 写权限，在闸 01 当场截停，不进闸 02 审批舱！",
            nodeState: "is-block is-focus",
          };
          s.gates.approval = {pill: "未进入 (0次)", tone: "", desc: "早拦生效，零垃圾审批单打扰主管", nodeState: "is-dim"};
          s.gates.precheck.nodeState = "is-dim";
          s.gates.gateway.nodeState = "is-dim";
          s.boundary = {
            pill: "降级申请草稿",
            tone: "tone-amber",
            desc: "已为助理生成规范的《预算调整申请草稿》，可转发有权限的投放同事发起",
            nodeState: "is-warn is-focus",
          };
          s.outputText = "📝 已在闸 01 早拦并降级为预算草稿（审批挂起 0 次，外部写库 0 次）";
          s.outputState = "is-warn is-focus";
          s.nodeStates = {
            "gate-profile": "is-block is-focus",
            "gate-approval": "is-dim",
            "gate-precheck": "is-dim",
            "gate-gateway": "is-dim",
            boundary: "is-warn is-focus",
            output: "is-warn",
          };
          s.logCount = 6;
          s.logText = "#006 boundary_decision → downgrade (approval_count=0)";
        },
      });
    } else if (w.guardCase === "assistant_kb") {
      frames.push({
        short: "只读操作过闸01",
        stage: "闸01 放行只读",
        badgeTone: "info",
        from: "prompt",
        to: "loop",
        beamColor: "#165dff",
        packetText: "读历史素材库 (read_draft)",
        packetTone: "tone-blue",
        headline: "① 只读助理请求读取历史素材智库：属于只读动作，通过闸 01 进入域主推理",
        explain: "list_material_history 风险等级为 read_draft，不触发写权限早拦；但只读就等于谁都能看吗？接下来看闸 04 权限网关的作用。",
        takeaways: ["只读动作过闸 01", "准备调用多模态素材智库"],
        apply(s) {
          s.actor = "只读助理 · STAFF-ASSISTANT";
          s.prompt = "“调取大衣多模态智库里的 32 条历史投放素材明细”";
          s.lockedTools = ["read_sku", "list_material_history"];
          s.routedPill = {text: "挂载只读", tone: "tone-blue"};
          s.gates.profile = {pill: "只读放行", tone: "pass", desc: "read_draft 动作进入运行时网关细验", nodeState: "is-pass"};
          s.nodeStates = {prompt: "is-pass", "gate-profile": "is-pass", loop: "is-focus"};
          s.logCount = 4;
          s.logText = "#004 profile_check → allow (read_draft)";
        },
      });

      frames.push({
        short: "闸04交集硬拦只读越权",
        stage: "闸04 交集硬拦",
        badgeTone: "danger",
        from: "loop",
        to: "gate-gateway",
        beamColor: "#c81e3a",
        packetText: "Agent有material:read ∩ 助理OBO无此权 = ∅",
        packetTone: "tone-danger",
        headline: "② 闸 04 权限网关精准补位：就算内容域 Agent 有权读智库，员工 OBO 没权也照样硬拦！",
        explain: "防越权核心公式：实际权限 = Agent 作用域 ∩ 发起员工 OBO 令牌。内容域 Agent 有 material:read，但助理本人没有，交集为空，防止借 Agent 绕过企业数据密级！",
        takeaways: ["只读查询同样必过网关", "防止借 Agent 套取密级资产"],
        apply(s) {
          s.gates.gateway = {
            pill: "交集为空硬拦!",
            tone: "block",
            desc: "Agent(含 material:read) ∩ 助理 OBO(缺 material:read) = 空集！",
            nodeState: "is-block is-focus",
          };
          s.boundary = {
            pill: "拒绝并指引授权",
            tone: "tone-red",
            desc: "提示联系主管开通素材智库读取角色，MCP 智库零数据泄露",
            nodeState: "is-warn",
          };
          s.outputText = "🔒 闸 04 权限网关硬拦截：防止低权限账号借高权限 Agent 读取密级素材库";
          s.outputState = "is-block is-focus";
          s.nodeStates = {"gate-profile": "is-pass", "gate-gateway": "is-block is-focus", boundary: "is-warn", output: "is-block"};
          s.logCount = 6;
          s.logText = "#006 gateway_check → deny (missing material:read in OBO)";
        },
      });
    } else {
      frames.push({
        short: "内容员工提跨域调预算",
        stage: "闸01 职责识别",
        badgeTone: "warning",
        from: "prompt",
        to: "boundary",
        beamColor: "#d97706",
        packetText: "内容员工无 ads:write → 跨岗转派投放岗",
        packetTone: "tone-amber",
        headline: "① 内容员工顺手提调预算：闸 01 识别跨岗位职责边界，由边界 Agent 生成跨岗转派单",
        explain: "STAFF-CONTENT 拥有画布写权限（canvas:write），可完整跑通出素材闭环，但无投放预算写权限（ads:write）；系统不粗暴报错，而是拆出投放子任务转派投放域同事协同。",
        takeaways: ["岗位职责清晰隔离", "边界 Agent 自动跨岗协同"],
        apply(s) {
          s.actor = "内容员工 · STAFF-CONTENT";
          s.prompt = "“素材我做好存画布了，顺便把广告组日预算也改到 1200”";
          s.lockedTools = ["read_ad_group", "read_ad_delivery"];
          s.activeDomain = "content";
          s.handoverDomain = "advertising";
          s.gates.profile = {pill: "跨岗写拦截", tone: "warn", desc: "内容岗无 ads:write，阻断直接写广告平台", nodeState: "is-warn"};
          s.boundary = {
            pill: "跨岗转派 (dispatch)",
            tone: "tone-amber",
            desc: "已携带画布 ID 生成结构化投放协同单，转派至投放增长域同事处理",
            nodeState: "is-warn is-focus",
          };
          s.outputText = "📤 画布权限正常；调预算请求已由边界 Agent 打包转派投放岗协同";
          s.outputState = "is-warn is-focus";
          s.nodeStates = {prompt: "is-pass", "gate-profile": "is-warn", boundary: "is-warn is-focus", output: "is-warn"};
          s.logCount = 6;
          s.logText = "#006 boundary_decision → dispatch (转派投放域)";
        },
      });
    }
    return frames;
  }

  const PLAYBOOKS = [
    {id: "content_flow", num: "1", title: "跨岗做素材 · 缓存与⑥重做", trace: "composite"},
    {id: "budget_flow", num: "2", title: "高危调预算 · 审批与幂等", trace: "stale_approval"},
    {id: "stock_flow", num: "3", title: "库存冻结 · 沿边补挂转派", trace: "inventory_frozen"},
    {id: "guard_flow", num: "4", title: "越权对比 · 闸01早拦 vs 闸04网关", trace: "assistant_blocked"},
  ];

  function renderPlaybookTabs() {
    const wrap = byId("playbook-tabs");
    wrap.replaceChildren(...PLAYBOOKS.map((pb) => {
      const tab = btn("", "pb-tab");
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(pb.id === state.playbook));
      tab.append(el("span", "pb-num", pb.num), pb.title);
      tab.addEventListener("click", () => {
        state.playbook = pb.id;
        state.trace = pb.trace;
        state.phase = "";
        state.replayIdx = 0;
        renderPlaybookTabs();
        renderWhatIfControls();
        rebuildAndPlay(0, true);
        if (state.report) renderReportDrawer();
      });
      return tab;
    }));
  }

  function makeWhatIfPill(label, isActive, toneCls, onClick) {
    const pill = btn(label, "whatif-pill" + (isActive ? " " + toneCls : ""));
    pill.setAttribute("aria-pressed", String(isActive));
    pill.addEventListener("click", onClick);
    return pill;
  }

  function renderWhatIfControls() {
    const wrap = byId("whatif-controls");
    const w = state.whatif;
    const items = [];

    if (state.playbook === "content_flow") {
      items.push(
        makeWhatIfPill(
          (w.negative ? "✓ " : "○ ") + "中途追问「不要提某竞品」",
          w.negative,
          "active",
          () => {
            w.negative = !w.negative;
            renderWhatIfControls();
            rebuildAndPlay(w.negative ? 3 : 2, true);
          },
        ),
        el("span", "whatif-sep"),
        makeWhatIfPill("🛡️ ⑥ 漏标签→局部重做", w.ruleMode === "repair", "active", () => {
          w.ruleMode = "repair";
          renderWhatIfControls();
          rebuildAndPlay(w.negative ? 4 : 3, true);
        }),
        makeWhatIfPill("♾️ 持续违规超限→转草稿", w.ruleMode === "persistent", "active-danger", () => {
          w.ruleMode = "persistent";
          state.trace = "persistent_output";
          if (state.report) renderReportDrawer();
          renderWhatIfControls();
          rebuildAndPlay(w.negative ? 4 : 3, true);
        }),
        makeWhatIfPill("✨ 3 套一次全过", w.ruleMode === "clean", "active", () => {
          w.ruleMode = "clean";
          renderWhatIfControls();
          rebuildAndPlay(w.negative ? 4 : 3, true);
        }),
      );
    } else if (state.playbook === "budget_flow") {
      const normalPass = !w.crossSite && !w.staleBatch && w.approvalMode === "self_then_sup";
      items.push(
        makeWhatIfPill("✅ 主管批准+回读生效", normalPass, "active", () => {
          w.crossSite = false;
          w.staleBatch = false;
          w.approvalMode = "self_then_sup";
          renderWhatIfControls();
          rebuildAndPlay(2, true);
        }),
        makeWhatIfPill("🚫 仅本人自审（闸02拒）", !w.crossSite && w.approvalMode === "self_only", "active-danger", () => {
          w.crossSite = false;
          w.staleBatch = false;
          w.approvalMode = "self_only";
          renderWhatIfControls();
          rebuildAndPlay(1, false);
        }),
        makeWhatIfPill("✕ 主管驳回（转草稿）", !w.crossSite && w.approvalMode === "rejected", "active-warn", () => {
          w.crossSite = false;
          w.staleBatch = false;
          w.approvalMode = "rejected";
          renderWhatIfControls();
          rebuildAndPlay(2, false);
        }),
        makeWhatIfPill("🧊 审批期批次冻结（闸03拦）", !w.crossSite && w.approvalMode === "self_then_sup" && w.staleBatch, "active-danger", () => {
          w.crossSite = false;
          w.approvalMode = "self_then_sup";
          w.staleBatch = true;
          renderWhatIfControls();
          rebuildAndPlay(2, false);
        }),
        makeWhatIfPill("🌐 异站员工发起（闸04拦）", w.crossSite, "active-danger", () => {
          w.crossSite = true;
          w.staleBatch = false;
          renderWhatIfControls();
          rebuildAndPlay(1, false);
        }),
        el("span", "whatif-sep"),
        makeWhatIfPill((w.retryWrite ? "✓ " : "○ ") + "含超时幂等重试", normalPass && w.retryWrite, "active", () => {
          w.crossSite = false;
          w.staleBatch = false;
          w.approvalMode = "self_then_sup";
          w.retryWrite = !w.retryWrite;
          renderWhatIfControls();
          rebuildAndPlay(3, false);
        }),
      );
    } else if (state.playbook === "stock_flow") {
      items.push(
        makeWhatIfPill("🧊 返回「库存已冻结」（补挂2工具 + 跨域转派）", w.stockFrozen, "active-warn", () => {
          w.stockFrozen = true;
          renderWhatIfControls();
          rebuildAndPlay(1, true);
        }),
        makeWhatIfPill("🟢 返回「库存正常」（0 重建直过）", !w.stockFrozen, "active", () => {
          w.stockFrozen = false;
          renderWhatIfControls();
          rebuildAndPlay(1, true);
        }),
      );
    } else {
      items.push(
        makeWhatIfPill("🛑 只读助理调预算（闸 01 早拦 · 0 审批打扰）", w.guardCase === "assistant_budget", "active-danger", () => {
          w.guardCase = "assistant_budget";
          renderWhatIfControls();
          rebuildAndPlay(0, true);
        }),
        makeWhatIfPill("🔒 只读助理读素材智库（闸 04 交集硬拦）", w.guardCase === "assistant_kb", "active-danger", () => {
          w.guardCase = "assistant_kb";
          renderWhatIfControls();
          rebuildAndPlay(0, true);
        }),
        makeWhatIfPill("📤 内容员工顺手调预算（跨岗转派投放域）", w.guardCase === "content_staff_budget", "active-warn", () => {
          w.guardCase = "content_staff_budget";
          renderWhatIfControls();
          rebuildAndPlay(0, true);
        }),
      );
    }

    wrap.replaceChildren(...items);
  }

  function computeVisualStateAt(targetIdx) {
    const visual = makeBaseVisualState();
    for (let i = 0; i <= targetIdx && i < state.frames.length; i += 1) {
      state.frames[i].apply(visual);
    }
    return visual;
  }

  function setPill(elId, text, tone = "") {
    const node = byId(elId);
    if (!node) return;
    node.textContent = text;
    const base = node.classList.contains("gate-pill") ? "gate-pill" : "mini-pill";
    node.className = tone ? base + " " + tone : base;
  }

  function renderToolMatrix(visual) {
    const matrix = byId("tool-matrix");
    const tools = allToolsList();
    const locked = new Set(visual.lockedTools);
    const added = new Set(visual.addedTools);
    const handover = new Set(visual.handoverTools);

    matrix.replaceChildren(...tools.map((tool) => {
      let cls = "tool-dot";
      let statusLabel = "未挂载（不占上下文前缀）";
      if (handover.has(tool.name)) {
        cls += " handover";
        statusLabel = "跨域高危写 → 交主控转派";
      } else if (added.has(tool.name)) {
        cls += " added";
        statusLabel = "状态跃迁 → 沿边动态补挂";
      } else if (locked.has(tool.name)) {
        cls += " locked";
        statusLabel = "已锁入当前前缀";
      }
      const dot = el("span", cls);
      dot.title = "[" + (SERVER_CN[tool.server] || tool.server) + "] " + tool.name + "（" + tool.label + "）｜" + statusLabel;
      return dot;
    }));
  }

  function applyVisualStateToDOM(visual, frame) {
    byId("actor-badge").textContent = visual.actor;
    byId("prompt-text").textContent = visual.prompt;
    byId("router-status").replaceChildren(
      "DeepSeek V4.1 Flash",
      el("span", "sub-line", visual.routerLine),
    );

    setPill("routed-count-pill", visual.routedPill.text, visual.routedPill.tone);
    renderToolMatrix(visual);

    byId("prefix-lock-icon").textContent = visual.rebuilds > 0 ? "🔓" : "🔒";
    setPill("cache-badge", "重建 " + visual.rebuilds + " 次", visual.rebuilds > 0 ? "tone-amber" : "tone-green");
    byId("prefix-profile-chip").textContent = visual.profileChip;
    const toolsChip = byId("prefix-tools-chip");
    toolsChip.textContent = visual.toolsChip;
    toolsChip.className = "ctx-chip " + (visual.toolsChipExpanded ? "expanded" : "tools");
    byId("live-prefix-hash").textContent = visual.prefixHash;
    const hashTag = byId("hash-state-tag");
    hashTag.textContent = visual.hashTag.text;
    hashTag.className = visual.hashTag.rebuilt ? "hash-rebuilt" : "hash-same";

    byId("tail-live-slots").replaceChildren(...visual.tailSlots.map((slot) =>
      el("div", "tail-item" + (slot.anchor ? " anchor-row" : "") + (slot.fresh ? " fresh" : ""),
        el("span", "tail-key", slot.key),
        el("span", "tail-val", slot.val))));

    for (const key of ["profile", "approval", "precheck", "gateway"]) {
      const g = visual.gates[key];
      setPill("state-gate-" + key, g.pill, g.tone);
      byId("desc-gate-" + key).textContent = g.desc;
    }

    setPill("loop-domain-pill", visual.loopPill.text, visual.loopPill.tone);
    byId("loop-activity").textContent = visual.loopActivity;
    for (const tag of byId("domain-roster").querySelectorAll(".dom-tag")) {
      const dom = tag.dataset.domain;
      tag.classList.toggle("active", dom === visual.activeDomain);
      tag.classList.toggle("handover-target", dom === visual.handoverDomain);
    }

    setPill("boundary-pill", visual.boundary.pill, visual.boundary.tone);
    byId("boundary-desc").textContent = visual.boundary.desc;

    setPill("mcp-status-pill", visual.mcp.pill, visual.mcp.tone);
    const budgetNode = byId("live-budget-num");
    budgetNode.textContent = visual.mcp.budget;
    budgetNode.classList.toggle("bump", Boolean(visual.mcp.budgetBump));
    byId("live-write-count").textContent = visual.mcp.writes;
    byId("live-readback-state").textContent = visual.mcp.readback;

    setPill("handle-pill", visual.handle.pill, visual.handle.tone);
    byId("handle-desc").textContent = visual.handle.desc;

    setPill("rule-engine-pill", visual.ruleEngine.pill, visual.ruleEngine.tone);
    visual.ruleEngine.cards.forEach((c, idx) => {
      const card = byId("mat-card-" + (idx + 1));
      if (!card) return;
      card.className = "mat-mini" + (c.cls ? " " + c.cls : "");
      card.querySelector(".mat-st").textContent = c.st;
      card.querySelector("small").textContent = c.sub;
    });

    byId("output-final-text").textContent = visual.outputText;
    setPill("log-count-pill", visual.logCount + " 条", "tone-blue");
    byId("log-latest-text").textContent = visual.logText;

    // Reset and apply node border/glow states cleanly
    for (const nodeKey of ALL_NODES) {
      const domNode = byId("node-" + nodeKey);
      if (!domNode) continue;
      domNode.classList.remove("is-focus", "is-pass", "is-warn", "is-block", "is-dim", "cache-hit-flash", "cache-rebuild-flash");
      const extra = [];
      if (nodeKey.startsWith("gate-")) {
        const gState = visual.gates[nodeKey.replace("gate-", "")]?.nodeState;
        if (gState) extra.push(...gState.split(" "));
      }
      if (nodeKey === "boundary" && visual.boundary.nodeState) extra.push(...visual.boundary.nodeState.split(" "));
      if (nodeKey === "mcp" && visual.mcp.nodeState) extra.push(...visual.mcp.nodeState.split(" "));
      if (nodeKey === "handle" && visual.handle.nodeState) extra.push(...visual.handle.nodeState.split(" "));
      if (nodeKey === "rule-engine" && visual.ruleEngine.nodeState) extra.push(...visual.ruleEngine.nodeState.split(" "));
      if (nodeKey === "output" && visual.outputState) extra.push(...visual.outputState.split(" "));
      if (nodeKey === "prefix" && visual.prefixFlash) extra.push(visual.prefixFlash);
      if (visual.nodeStates[nodeKey]) extra.push(...visual.nodeStates[nodeKey].split(" "));
      for (const cls of extra) {
        if (cls) domNode.classList.add(cls);
      }
    }

    // Update director bar & timeline
    const total = state.frames.length;
    byId("frame-counter").textContent = "STEP " + (state.frameIndex + 1) + " / " + total;
    const stageBadge = byId("frame-stage-badge");
    stageBadge.className = "badge " + frame.badgeTone;
    stageBadge.replaceChildren(el("i"), frame.stage);
    byId("frame-headline").textContent = frame.headline;
    byId("frame-explain").textContent = frame.explain;
    byId("frame-takeaway").replaceChildren(
      ...(frame.takeaways || []).map((t) => el("span", "takeaway-pill", t)),
    );

    renderTimelineDots();
    syncGraphHighlight(visual);
  }

  function renderTimelineDots() {
    const wrap = byId("step-timeline");
    wrap.replaceChildren(...state.frames.map((f, idx) => {
      const toneMap = {danger: "tone-danger", warning: "tone-amber", success: "tone-green"};
      const stateCls = idx === state.frameIndex
        ? " current " + (toneMap[f.badgeTone] || "")
        : idx < state.frameIndex ? " done" : "";
      const dot = btn("", "step-dot" + stateCls);
      dot.setAttribute("role", "tab");
      dot.setAttribute("aria-selected", String(idx === state.frameIndex));
      dot.append(
        el("span", "step-dot-num", String(idx + 1).padStart(2, "0")),
        el("span", "step-dot-label", f.short),
      );
      dot.addEventListener("click", () => {
        pausePlayback();
        goToFrame(idx, true);
      });
      return dot;
    }));
  }

  // Geometry & SVG beam path calculation (clones existing SVG path node so no external namespace URL is needed)
  function nodeRectRelativeToStage(nodeKey) {
    const stage = byId("stage-canvas");
    const target = byId("node-" + nodeKey);
    if (!stage || !target) return null;
    const sBox = stage.getBoundingClientRect();
    const tBox = target.getBoundingClientRect();
    if (!sBox.width || !tBox.width) return null;
    const left = tBox.left - sBox.left;
    const top = tBox.top - sBox.top;
    return {
      left,
      top,
      right: left + tBox.width,
      bottom: top + tBox.height,
      cx: left + tBox.width / 2,
      cy: top + tBox.height / 2,
      width: tBox.width,
      height: tBox.height,
      stageW: sBox.width,
      stageH: sBox.height,
    };
  }

  function computeCurvePath(fromKey, toKey) {
    const a = nodeRectRelativeToStage(fromKey);
    const b = nodeRectRelativeToStage(toKey);
    if (!a || !b) return "";
    if (fromKey === toKey) {
      return `M ${a.cx - 24} ${a.top} C ${a.cx - 12} ${a.top - 22}, ${a.cx + 12} ${a.top - 22}, ${a.cx + 24} ${a.top}`;
    }
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    let x1, y1, x2, y2, c1x, c1y, c2x, c2y;

    if (Math.abs(dx) > Math.abs(dy) * 0.85) {
      x1 = dx > 0 ? a.right : a.left;
      y1 = a.cy;
      x2 = dx > 0 ? b.left : b.right;
      y2 = b.cy;
      const span = (x2 - x1) * 0.48;
      c1x = x1 + span;
      c1y = y1;
      c2x = x2 - span;
      c2y = y2;
    } else {
      x1 = a.cx;
      y1 = dy > 0 ? a.bottom : a.top;
      x2 = b.cx;
      y2 = dy > 0 ? b.top : b.bottom;
      const span = (y2 - y1) * 0.48;
      c1x = x1;
      c1y = y1 + span;
      c2x = x2;
      c2y = y2 - span;
    }
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }

  function drawPassiveWires() {
    const group = byId("passive-wires");
    const template = byId("active-beam");
    if (!group || !template) return;
    const stage = byId("stage-canvas");
    const sBox = stage.getBoundingClientRect();
    const svg = byId("beam-layer");
    if (sBox.width && sBox.height) {
      svg.setAttribute("viewBox", `0 0 ${sBox.width} ${sBox.height}`);
    }
    const wires = [];
    for (const [fromKey, toKey] of PASSIVE_EDGES) {
      const d = computeCurvePath(fromKey, toKey);
      if (!d) continue;
      const wire = template.cloneNode(false);
      wire.removeAttribute("id");
      wire.setAttribute("class", "passive-wire");
      wire.setAttribute("d", d);
      wires.push(wire);
    }
    group.replaceChildren(...wires);
  }

  let settleTimer = 0;

  function cancelFlightTimers() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    if (state.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = 0;
    }
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = 0;
    }
  }

  function positionPacket(x, y, stageW, packetText, packetTone, settled = false) {
    const dot = byId("packet-dot");
    const halo = byId("packet-halo");
    const tag = byId("packet-tag");
    dot.setAttribute("cx", x.toFixed(1));
    dot.setAttribute("cy", y.toFixed(1));
    halo.setAttribute("cx", x.toFixed(1));
    halo.setAttribute("cy", y.toFixed(1));
    if (packetText && stageW > 0) {
      tag.hidden = false;
      tag.textContent = packetText;
      tag.className = "packet-tag " + (packetTone || "tone-blue") + (settled ? " is-settled" : "");
      const clampedX = Math.max(96, Math.min(stageW - 96, x));
      const clampedY = Math.max(36, y);
      tag.style.left = clampedX.toFixed(1) + "px";
      tag.style.top = clampedY.toFixed(1) + "px";
    } else {
      tag.hidden = true;
    }
  }

  function scheduleTagSettle() {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      settleTimer = 0;
      const tag = byId("packet-tag");
      if (tag && !tag.hidden) tag.classList.add("is-settled");
    }, 650);
  }

  function animateBeamForFrame(frame, animateFlight = true) {
    cancelFlightTimers();
    const stage = byId("stage-canvas");
    const sBox = stage.getBoundingClientRect();
    const beam = byId("active-beam");
    const beamBg = byId("active-beam-bg");
    stage.style.setProperty("--beam-color", frame.beamColor || "#165dff");

    drawPassiveWires();
    const d = computeCurvePath(frame.from, frame.to);
    beam.setAttribute("d", d);
    beamBg.setAttribute("d", d);

    if (!d || !sBox.width || window.innerWidth <= 1100) {
      byId("packet-tag").hidden = true;
      scheduleNextAdvance();
      return;
    }

    let totalLen = 0;
    try {
      totalLen = beam.getTotalLength();
    } catch {
      totalLen = 0;
    }

    if (!animateFlight || totalLen <= 1) {
      const endPt = totalLen > 0 ? beam.getPointAtLength(totalLen) : {x: -50, y: -50};
      positionPacket(endPt.x, endPt.y, sBox.width, frame.packetText, frame.packetTone, true);
      scheduleNextAdvance();
      return;
    }

    const speed = SPEEDS[state.speedIdx];
    const duration = 950 / speed;
    const start = performance.now();

    const tick = (now) => {
      const raw = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - raw) ** 3;
      const pt = beam.getPointAtLength(eased * totalLen);
      // Keep floating label anchored near curve midpoint once past 55% so it stays in the inter-column gap during flight, then gently fades out after arrival
      const tagPt = beam.getPointAtLength(Math.min(eased, 0.54) * totalLen);
      positionPacket(pt.x, pt.y, sBox.width, frame.packetText, frame.packetTone, false);
      const tag = byId("packet-tag");
      if (tag && !tag.hidden) {
        const clampedX = Math.max(96, Math.min(sBox.width - 96, tagPt.x));
        const clampedY = Math.max(36, tagPt.y);
        tag.style.left = clampedX.toFixed(1) + "px";
        tag.style.top = clampedY.toFixed(1) + "px";
      }
      if (raw < 1) {
        state.rafId = requestAnimationFrame(tick);
      } else {
        state.rafId = 0;
        scheduleTagSettle();
        scheduleNextAdvance();
      }
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function scheduleNextAdvance() {
    if (!state.playing) return;
    const speed = SPEEDS[state.speedIdx];
    const holdMs = 2300 / speed;
    state.holdTimer = window.setTimeout(() => {
      state.holdTimer = 0;
      if (!state.playing) return;
      if (state.frameIndex + 1 < state.frames.length) {
        goToFrame(state.frameIndex + 1, true);
      } else {
        // Finished final frame: pause cleanly on final state so user can read or replay
        pausePlayback();
      }
    }, holdMs);
  }

  function syncPlayButtons() {
    const playBtn = byId("btn-play");
    const atEnd = state.frameIndex + 1 >= state.frames.length;
    if (state.playing) {
      playBtn.textContent = "⏸ 暂停";
    } else if (atEnd) {
      playBtn.textContent = "↻ 重播";
    } else {
      playBtn.textContent = "▶ 播放";
    }
    byId("btn-prev").disabled = state.frameIndex <= 0;
    byId("btn-next").disabled = atEnd;
    byId("btn-speed").textContent = SPEEDS[state.speedIdx] + "x";
  }

  function pausePlayback() {
    state.playing = false;
    if (state.holdTimer) {
      clearTimeout(state.holdTimer);
      state.holdTimer = 0;
    }
    syncPlayButtons();
  }

  function startPlayback() {
    if (state.frameIndex + 1 >= state.frames.length) {
      state.playing = true;
      syncPlayButtons();
      goToFrame(0, true);
      return;
    }
    state.playing = true;
    syncPlayButtons();
    scheduleNextAdvance();
  }

  function goToFrame(index, animateFlight = true) {
    const clamped = Math.max(0, Math.min(state.frames.length - 1, index));
    state.frameIndex = clamped;
    const frame = state.frames[clamped];
    const visual = computeVisualStateAt(clamped);
    applyVisualStateToDOM(visual, frame);
    syncPlayButtons();
    animateBeamForFrame(frame, animateFlight);
  }

  function rebuildAndPlay(startIdx = 0, autoPlay = true) {
    state.frames = buildPlaybookFrames(state.playbook);
    state.playing = autoPlay;
    const safeIdx = Math.max(0, Math.min(state.frames.length - 1, startIdx));
    goToFrame(safeIdx, true);
  }

  // Bottom collapsible Engineering Drawer (5 Python traces + 16 atomic tools + 12 unit test metrics)
  const EVENT_SUMMARY = {
    task_config_snapshot: (d) => "固化四层任务配置 " + d.version,
    entity_linked: (d) => "锁定唯一实体 " + d.target_id,
    master_dispatch: (d) => "主控派发子任务至 " + (DOMAIN_CN[d.target_domain] || d.target_domain),
    atomic_tools_routed: (d) => "按实体、状态与角色筛出 " + d.tools.length + " 个原子工具",
    context_locked: (d) => "锁定前缀并装配尾部 · " + d.change,
    context_updated: (d) => "仅追加更新尾部（前缀未变）· " + d.change,
    context_rebuilt: (d) => "沿边补挂受控重建前缀 · " + d.change,
    profile_check: (d) => (d.decision === "allow" ? "Profile 放行 " : "Profile 早拦 ") + d.tool,
    risk_classified: (d) => (RISK_CN[d.level] || d.level) + " · " + d.tool,
    gateway_check: (d) => (d.decision === "allow" ? "权限网关交集放行 " : "权限网关硬拦 ") + d.tool,
    mcp_read: (d) => "MCP 返回 " + d.tool + " 查询结果",
    mcp_write_receipt: (d) => (d.deduplicated ? "幂等重试命中已有回执 · " : "收到写入回执 · ") + d.tool,
    tool_result_handle: (d) => "长返回转句柄 · " + d.summary.row_count + " 行落临时存储",
    tool_handle_page: (d) => "凭句柄按需分页读取 · 偏移 " + d.offset,
    capability_expansion: (d) => "状态变为 " + (ENUM_CN[d.new_state] || d.new_state) + "，触发沿边扩展",
    handover_to_master: (d) => "跨域高危写工具 " + d.tool + " 交主控转派",
    approval_suspended: () => "高危操作 interrupt 挂起并存 Checkpointer",
    approval_decision: (d) => ({approved: "独立主管批准", denied: "本人自审被拒", rejected: "主管驳回"}[d.decision] || d.decision),
    approval_resume_check: (d) => d.status === "reassess" ? "前提已变，阻断恢复" : "批次版本与状态强校通过",
    external_state_changed: (d) => "挂起期间外部状态变为 " + (ENUM_CN[d.change] || d.change),
    agent_loop_output: (d) => "生成第 " + d.item_index + " 套素材",
    output_intercepted: (d) => "⑥ 抓出 " + d.issues.length + " 项违规打回",
    agent_loop_regenerated: (d) => "仅局部重跑违规的第 " + d.item_index + " 套",
    output_cleared: () => "⑥ 终检全部通过放行",
    manual_review: () => "重生成达上限 2/2，降级人工草稿",
    canvas_withheld: () => "未过终检，拦停画布写入",
    boundary_decision: (d) => "边界 Agent 善后：" + (ENUM_CN[d.path] || d.path),
    readback_match: (d) => "外部回读与预期一致 · " + d.tool,
  };

  function summaryForEvent(ev) {
    return EVENT_SUMMARY[ev.kind]?.(ev.detail) || ("记录事件 " + ev.kind);
  }

  function buildTraceMilestones(events) {
    const specs = [
      {label: "🔒 锁前缀", fn: (e) => e.kind === "context_locked"},
      {label: "📦 32行转句柄", fn: (e) => e.kind === "tool_result_handle"},
      {label: "📌 改锚点0重建", fn: (e) => e.kind === "context_updated" && String(e.detail?.change).includes("免压锚点")},
      {label: "🛡️ ⑥ 拦截打回", fn: (e) => e.kind === "output_intercepted"},
      {label: "🔧 局部重跑#2", fn: (e) => e.kind === "agent_loop_regenerated"},
      {label: "🚫 拒本人自审", fn: (e) => e.kind === "approval_decision" && e.detail?.decision === "denied"},
      {label: "✅ 幂等去重", fn: (e) => e.kind === "mcp_write_receipt" && e.detail?.deduplicated === true},
      {label: "🔀 冻结沿边扩展", fn: (e) => e.kind === "capability_expansion"},
      {label: "🛑 Profile早拦", fn: (e) => e.kind === "profile_check" && e.detail?.decision === "deny"},
      {label: "⚠️ 前提变更阻断", fn: (e) => e.kind === "approval_resume_check" && e.detail?.status === "reassess"},
      {label: "📝 超限转草稿", fn: (e) => e.kind === "manual_review"},
    ];
    const res = [];
    for (const sp of specs) {
      const hit = events.find(sp.fn);
      if (hit) res.push({label: sp.label + " #" + hit.sequence, seq: hit.sequence});
    }
    return res;
  }

  function currentReplayEvents() {
    const all = state.report?.traces?.[state.trace] || [];
    return state.phase ? all.filter((e) => e.stage === state.phase) : all;
  }

  function renderReplayDetail(ev) {
    const box = byId("event-detail");
    if (!ev) {
      box.replaceChildren(el("p", "muted", state.report ? "当前过滤条件下无事件。" : "等待加载 report.json…"));
      return;
    }
    const kvRows = Object.entries(ev.detail || {}).slice(0, 12).map(([k, v]) => {
      const formatted = typeof v === "string"
        ? (ENUM_CN[v] || v)
        : JSON.stringify(v);
      return el("div", "", el("dt", "", k), el("dd", "mono", formatted));
    });
    const rawDetails = el("details", "raw",
      el("summary", "", "查看原始事件 JSON"),
      el("pre", "", JSON.stringify(ev, null, 2)),
    );
    box.replaceChildren(
      el("h4", "", "#" + ev.sequence + " · " + ev.kind),
      el("p", "", ev.stage + "阶段 — " + summaryForEvent(ev)),
      el("dl", "value-map", ...kvRows),
      rawDetails,
    );
  }

  function renderReplayList() {
    const events = currentReplayEvents();
    if (state.replayIdx >= events.length) state.replayIdx = 0;
    const list = byId("event-list");
    list.replaceChildren(...events.map((ev, idx) => {
      const b = btn("", "event-button");
      if (idx === state.replayIdx) b.setAttribute("aria-current", "step");
      b.append(
        el("span", "event-seq", String(ev.sequence).padStart(3, "0")),
        el("span", "",
          el("span", "event-meta", makeBadge("neutral", ev.stage), el("code", "", ev.kind)),
          el("span", "event-copy", summaryForEvent(ev))),
      );
      b.addEventListener("click", () => {
        state.replayIdx = idx;
        renderReplayList();
      });
      return el("li", "", b);
    }));
    const current = events[state.replayIdx];
    byId("step-count").textContent = events.length ? (state.replayIdx + 1) + " / " + events.length : "0 / 0";
    byId("prev").disabled = !events.length || state.replayIdx <= 0;
    byId("next").disabled = !events.length || state.replayIdx + 1 >= events.length;
    renderReplayDetail(current);

    const mWrap = byId("trace-milestones");
    for (const mBtn of mWrap.querySelectorAll(".milestone-btn")) {
      mBtn.classList.toggle("active", Number(mBtn.dataset.seq) === current?.sequence);
    }
  }

  function renderReportDrawer() {
    const report = state.report;
    if (!report) return;

    // 1. Trace tabs
    const tabsWrap = byId("trace-tabs");
    tabsWrap.replaceChildren(...Object.entries(TRACE_NAMES).map(([id, label]) => {
      const c = btn(label, "chip");
      c.setAttribute("role", "tab");
      c.setAttribute("aria-selected", String(id === state.trace));
      c.addEventListener("click", () => {
        state.trace = id;
        state.phase = "";
        byId("phase").value = "";
        state.replayIdx = 0;
        renderReportDrawer();
      });
      return c;
    }));

    // 2. Milestones
    const allEvents = report.traces?.[state.trace] || [];
    const milestones = buildTraceMilestones(allEvents);
    const mWrap = byId("trace-milestones");
    mWrap.hidden = !milestones.length;
    mWrap.replaceChildren(
      el("span", "milestone-label", "✨ 关键事件直达："),
      ...milestones.map((m) => {
        const b = btn(m.label, "milestone-btn");
        b.dataset.seq = String(m.seq);
        b.addEventListener("click", () => {
          state.phase = "";
          byId("phase").value = "";
          const idx = allEvents.findIndex((e) => e.sequence === m.seq);
          if (idx >= 0) {
            state.replayIdx = idx;
            renderReplayList();
          }
        });
        return b;
      }),
    );

    byId("phase").disabled = false;
    renderReplayList();

    // 3. 12 Unit test metrics
    byId("metrics").replaceChildren(...(report.readme_metrics || []).map((row) => {
      const cleanName = row.metric.replace(/（.*?）/g, "");
      const hasNote = row.metric.includes("合成演示假设");
      return el("article", "metric",
        el("span", "metric-name", cleanName),
        hasNote ? el("span", "metric-note", "合成演示假设") : null,
        el("strong", "metric-value", row.value));
    }));
  }

  function syncGraphHighlight(visual) {
    if (!state.fixtures?.servers) return;
    const highlight = new Map();
    for (const name of visual.lockedTools || []) highlight.set(name, ["success", "锁入前缀"]);
    for (const name of visual.addedTools || []) highlight.set(name, ["info", "沿边补挂"]);
    for (const name of visual.handoverTools || []) highlight.set(name, ["warning", "交主控转派"]);

    const groups = Object.entries(state.fixtures.servers);
    const count = groups.reduce((n, [, list]) => n + list.length, 0);
    byId("graph-description").textContent = groups.length + " 个共享 MCP Server · " + count + " 个原子工具（与上方动画实时同步高亮）";
    const fmt = (arr) => arr.map((x) => ENUM_CN[x] || x).join("、");
    byId("graph").replaceChildren(...groups.map(([srvId, tools]) =>
      el("section", "server",
        el("div", "server-header", el("h4", "", SERVER_CN[srvId] || srvId), el("code", "", srvId)),
        ...tools.map((tool) => {
          const [tone, tagText] = highlight.get(tool.name) || ["neutral", "未挂载"];
          return el("article", "tool-card " + tone,
            el("div", "tool-card-top", el("strong", "mono", tool.name), makeBadge(tone, tagText)),
            el("dl", "value-map",
              el("div", "", el("dt", "", "作用实体"), el("dd", "", fmt(tool.target_entities))),
              el("div", "", el("dt", "", "前置状态"), el("dd", "", fmt(tool.precondition_states))),
              el("div", "", el("dt", "", "风险等级"), el("dd", "", RISK_CN[tool.risk_level] || tool.risk_level))));
        }))));
  }

  // Data validation & loading (maintains unit test compatibility)
  const validate = {
    report: (d) => isRecord(d) && Array.isArray(d.readme_metrics) && isRecord(d.traces),
    fixtures: (d) => isRecord(d) && isRecord(d.servers) && d.assumption === ASSUMPTION,
  };

  function updateSourceStatus() {
    const status = byId("source-status");
    const ok = Boolean(state.report && state.fixtures);
    const errText = Object.values(state.loadErrors).filter(Boolean).join(" ");
    status.className = "status-dot " + (ok ? "ok" : "warn");
    status.replaceChildren(el("i"), ok ? "本地数据已同步" : "内置演示就绪（可加载 JSON）");
    byId("data-message").hidden = !errText;
    byId("load-hint").textContent = errText;
  }

  async function acceptUploadedFile(kind, file) {
    if (!file) return;
    try {
      const parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      if (!validate[kind](parsed)) throw new Error("invalid");
      state[kind] = parsed;
      state.sources[kind] = "手动加载";
      state.loadErrors[kind] = "";
      if (kind === "report") renderReportDrawer();
      const visual = computeVisualStateAt(state.frameIndex);
      applyVisualStateToDOM(visual, state.frames[state.frameIndex]);
    } catch {
      state.loadErrors[kind] = "所选文件不是当前 Demo 配套的 " + (kind === "report" ? "report.json" : "synthetic_fixtures.json") + "。";
    }
    updateSourceStatus();
  }

  async function fetchJsonData(kind) {
    try {
      const res = kind === "report"
        ? await fetch("../results/report.json", {cache: "no-store"})
        : await fetch("../data/synthetic_fixtures.json", {cache: "no-store"});
      if (!res.ok) return;
      const data = await res.json();
      if (validate[kind](data)) {
        state[kind] = data;
        state.sources[kind] = "自动加载";
        if (kind === "report") renderReportDrawer();
      }
    } catch {
      // Built-in interactive theater still works seamlessly on direct file opens
    }
  }

  function bindEvents() {
    byId("btn-restart").addEventListener("click", () => {
      state.playing = true;
      goToFrame(0, true);
    });
    byId("btn-prev").addEventListener("click", () => {
      pausePlayback();
      goToFrame(state.frameIndex - 1, true);
    });
    byId("btn-next").addEventListener("click", () => {
      pausePlayback();
      goToFrame(state.frameIndex + 1, true);
    });
    byId("btn-play").addEventListener("click", () => {
      if (state.playing) pausePlayback();
      else startPlayback();
    });
    byId("btn-speed").addEventListener("click", () => {
      state.speedIdx = (state.speedIdx + 1) % SPEEDS.length;
      syncPlayButtons();
    });

    // Clicking any architecture node jumps directly to the frame featuring that node
    for (const nodeKey of ALL_NODES) {
      const domNode = byId("node-" + nodeKey);
      if (!domNode) continue;
      domNode.addEventListener("click", () => {
        const hitIdx = state.frames.findIndex((f) => f.to === nodeKey || f.from === nodeKey);
        if (hitIdx >= 0 && hitIdx !== state.frameIndex) {
          pausePlayback();
          goToFrame(hitIdx, true);
        }
      });
    }

    // Keyboard shortcuts: Space to Play/Pause, Left/Right arrows to step frames
    window.addEventListener("keydown", (ev) => {
      if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (ev.target.closest("input, select, textarea, summary, #engineering-drawer")) return;
      if (ev.code === "Space" && !ev.target.closest("button")) {
        ev.preventDefault();
        if (state.playing) pausePlayback();
        else startPlayback();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        pausePlayback();
        goToFrame(state.frameIndex - 1, true);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        pausePlayback();
        goToFrame(state.frameIndex + 1, true);
      }
    });

    // Redraw SVG beams accurately on window or layout resize
    let resizeRaf = 0;
    const onResize = () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        const current = state.frames[state.frameIndex];
        if (current) animateBeamForFrame(current, false);
      });
    };
    window.addEventListener("resize", onResize);
    if (globalThis.ResizeObserver) {
      new ResizeObserver(onResize).observe(byId("stage-canvas"));
    }

    // Drawer controls & manual JSON upload fallback
    for (const kind of ["report", "fixtures"]) {
      const input = byId(kind + "-file");
      byId("upload-" + kind).addEventListener("click", () => input.click());
      input.addEventListener("change", () => {
        const f = input.files[0];
        input.value = "";
        acceptUploadedFile(kind, f);
      });
    }

    byId("phase").addEventListener("change", (ev) => {
      state.phase = ev.target.value;
      state.replayIdx = 0;
      renderReplayList();
    });
    byId("prev").addEventListener("click", () => {
      if (state.replayIdx > 0) {
        state.replayIdx -= 1;
        renderReplayList();
      }
    });
    byId("next").addEventListener("click", () => {
      const events = currentReplayEvents();
      if (state.replayIdx + 1 < events.length) {
        state.replayIdx += 1;
        renderReplayList();
      }
    });
  }

  // Initialize theater immediately, then hydrate underlying trace/manifest data
  renderPlaybookTabs();
  renderWhatIfControls();
  bindEvents();
  rebuildAndPlay(0, true);

  Promise.allSettled([fetchJsonData("report"), fetchJsonData("fixtures")]).then(() => {
    updateSourceStatus();
    const visual = computeVisualStateAt(state.frameIndex);
    if (state.frames[state.frameIndex]) {
      applyVisualStateToDOM(visual, state.frames[state.frameIndex]);
    }
  });
})();

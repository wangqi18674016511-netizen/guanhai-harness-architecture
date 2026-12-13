"use strict";

(() => {
  const byId = (id) => document.getElementById(id);
  const ASSUMPTION = "所有预算金额与素材套数均为合成演示假设";
  const isRecord = (val) => val !== null && typeof val === "object" && !Array.isArray(val);

  function el(tag, cls = "", ...kids) {
    const node = document.createElement(tag);
    if (typeof cls === "string" && cls) node.className = cls;
    else if (isRecord(cls)) kids.unshift(cls);
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false) continue;
      if (typeof kid === "string") node.append(document.createTextNode(kid));
      else if (kid instanceof Node) node.append(kid);
      else if (isRecord(kid)) {
        for (const [k, v] of Object.entries(kid)) {
          if (v !== null && v !== undefined) node.setAttribute(k, String(v));
        }
      }
    }
    return node;
  }

  function btn(label, cls = "") {
    const node = el("button", cls, label);
    node.type = "button";
    return node;
  }

  function badge(tone, text) {
    return el("span", "badge " + tone, el("i"), text);
  }

  // Clone pure SVG elements from hidden inline prototype (no external namespace URL string needed)
  function svgEl(tag, attrs = {}, ...kids) {
    const proto = tag === "svg" ? byId("svg-proto") : byId("proto-" + tag);
    const node = proto.cloneNode(false);
    node.removeAttribute("id");
    node.removeAttribute("style");
    node.removeAttribute("aria-hidden");
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    }
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false) continue;
      node.append(typeof kid === "string" ? document.createTextNode(kid) : kid);
    }
    return node;
  }

  const DEFAULT_TOOLS = [
    {server: "product_inventory", name: "read_sku", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["content_pending", "inventory_pending", "inventory_frozen"], output_states: ["sku_loaded"], allowed_profiles: ["content", "supply_chain", "advertising"], cn: "读商品主数据"},
    {server: "product_inventory", name: "check_inventory", domain: "supply_chain", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["inventory_pending", "inventory_frozen"], output_states: ["inventory_available", "inventory_frozen"], allowed_profiles: ["content", "supply_chain", "advertising"], cn: "核查批次库存"},
    {server: "product_inventory", name: "list_alternative_batches", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["inventory_frozen"], output_states: ["alternative_batches_found"], allowed_profiles: ["content", "supply_chain"], cn: "查替代可用批次"},
    {server: "product_inventory", name: "allocate_stock", domain: "supply_chain", risk_level: "high_risk", target_entities: ["sku"], precondition_states: ["inventory_frozen"], output_states: ["stock_allocated"], allowed_profiles: ["supply_chain"], cn: "跨仓调拨库存"},
    {server: "multimodal_kb", name: "list_material_history", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["content_pending"], output_states: ["material_history_loaded"], allowed_profiles: ["content"], cn: "查32行历史素材"},
    {server: "multimodal_kb", name: "load_presale_guidelines", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["inventory_frozen"], output_states: ["presale_guidelines_loaded"], allowed_profiles: ["content"], cn: "加载预售规范"},
    {server: "multimodal_kb", name: "read_material_spec", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["presale_guidelines_loaded"], output_states: ["material_spec_loaded"], allowed_profiles: ["content"], cn: "读素材规格"},
    {server: "multimodal_kb", name: "inspect_material_format", domain: "content", risk_level: "read_draft", target_entities: ["material_asset"], precondition_states: ["inventory_frozen"], output_states: ["format_checked"], allowed_profiles: ["content"], cn: "校验素材格式"},
    {server: "customer_canvas", name: "save_canvas", domain: "content", risk_level: "reversible_write", target_entities: ["sku"], precondition_states: ["content_pending"], output_states: ["canvas_saved"], allowed_profiles: ["content"], cn: "保存投放画布"},
    {server: "customer_canvas", name: "read_canvas", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["content_pending"], output_states: ["canvas_loaded"], allowed_profiles: ["content"], cn: "回读画布核对"},
    {server: "customer_canvas", name: "read_buyer_profile", domain: "content", risk_level: "read_draft", target_entities: ["buyer"], precondition_states: ["buyer_linked"], output_states: ["buyer_profile_loaded"], allowed_profiles: ["content"], cn: "读买家画像"},
    {server: "customer_canvas", name: "read_canvas_template", domain: "content", risk_level: "read_draft", target_entities: ["sku"], precondition_states: ["template_pending"], output_states: ["canvas_template_loaded"], allowed_profiles: ["content"], cn: "读画布模板"},
    {server: "external_platform", name: "adjust_ad_budget", domain: "advertising", risk_level: "high_risk", target_entities: ["ad_group"], precondition_states: ["budget_pending"], output_states: ["budget_adjusted"], allowed_profiles: ["advertising"], cn: "调整广告日预算"},
    {server: "external_platform", name: "read_ad_group", domain: "advertising", risk_level: "read_draft", target_entities: ["ad_group"], precondition_states: ["budget_pending"], output_states: ["ad_group_loaded"], allowed_profiles: ["advertising"], cn: "读广告组回读"},
    {server: "external_platform", name: "read_ad_delivery", domain: "advertising", risk_level: "read_draft", target_entities: ["ad_group"], precondition_states: ["budget_pending"], output_states: ["ad_delivery_loaded"], allowed_profiles: ["advertising"], cn: "读实时消耗"},
    {server: "external_platform", name: "read_platform_policy", domain: "advertising", risk_level: "read_draft", target_entities: ["ad_group"], precondition_states: ["platform_policy_pending"], output_states: ["platform_policy_loaded"], allowed_profiles: ["advertising"], cn: "读平台政策"},
  ];

  const SERVER_CN = {
    product_inventory: "商品与库存 Server",
    multimodal_kb: "多模态智库 Server",
    customer_canvas: "客户画布 Server",
    external_platform: "外部平台 Server",
  };
  const DOMAIN_CN = {content: "内容域", advertising: "投放域", supply_chain: "供应链域"};
  const RISK_CN = {read_draft: "只读与草稿", reversible_write: "可回滚写操作", high_risk: "高风险写操作"};
  const ENUM_CN = {
    sku: "商品 SKU", ad_group: "广告组", buyer: "买家", material_asset: "素材资产",
    content_pending: "待生成素材", inventory_pending: "待核查库存", inventory_available: "库存正常",
    inventory_frozen: "库存已冻结", stock_allocated: "已完成调拨", budget_pending: "待调整预算",
    budget_adjusted: "预算已调整", sku_loaded: "商品已读", material_history_loaded: "历史素材已读",
    alternative_batches_found: "替代批次已查", presale_guidelines_loaded: "预售规范已读",
    material_spec_loaded: "规格已读", format_checked: "格式已检", canvas_saved: "画布已存",
    canvas_loaded: "画布已读", buyer_profile_loaded: "画像已读", buyer_linked: "买家已绑",
    template_pending: "待读模板", platform_policy_pending: "待查规则", canvas_template_loaded: "模板已读",
    ad_group_loaded: "广告组已读", ad_delivery_loaded: "消耗已读", platform_policy_loaded: "规则已读",
    content: "内容域", advertising: "投放域", supply_chain: "供应链域",
    approved: "已批准", denied: "已拒绝", rejected: "已驳回", reassess: "阻断重评",
    validated: "强校通过", allow: "放行", deny: "拦截", downgrade: "降级草稿",
    dispatch: "跨岗转派", escalate: "升级审批", clarify: "反问澄清", terminate: "终止调用",
  };
  const TRACE_NAMES = {
    composite: "跨岗复合请求",
    inventory_frozen: "库存冻结扩展",
    assistant_blocked: "助理前置早拦",
    stale_approval: "恢复前提变更",
    persistent_output: "输出降级草稿",
  };

  const ACTS = [
    {
      id: "panorama",
      num: "1",
      tab: "全景双轨推镜头",
      kicker: "ACT 01 / 05 · 架构全局空间直觉",
      title: "一条复合请求的全景双轨推镜头",
      subtitle: "看一句“出 3 套大衣素材 + 日预算 500 调到 1200”如何在底座拆单、双轨并行锁缓存与过硬闸门。",
      trace: "composite",
    },
    {
      id: "context",
      num: "2",
      tab: "前缀缓存正反碰撞",
      kicker: "ACT 02 / 05 · 上下文槽位纪律",
      title: "上下文内存条正反同屏碰撞实验",
      subtitle: "亲手注入“中途禁词追问”与“32 行历史素材大 JSON”，直观对比传统缓存碎裂 vs Harness 前缀铁锁。",
      trace: "composite",
    },
    {
      id: "graph",
      num: "3",
      tab: "能力图谱拓扑生长",
      kicker: "ACT 03 / 05 · Neo4j 原子能力路由",
      title: "能力图谱 16 节点筛选与状态沿边生长",
      subtitle: "看运行时返回“库存已冻结”时，电流如何沿状态边补挂 2 个本域工具，并把跨域调拨弹成转派单。",
      trace: "inventory_frozen",
    },
    {
      id: "gates",
      num: "4",
      tab: "四道闸门闯关滑道",
      kicker: "ACT 04 / 05 · 确定性执行治理",
      title: "四道治理硬闸门闯关轨道 & 幂等回读账本",
      subtitle: "发射 5 种不同角色与突发扰动小球，看哪道门精准拦截、何时零打扰降级草稿、重试为何只写 1 次。",
      trace: "stale_approval",
    },
    {
      id: "rule6",
      num: "5",
      tab: "⑥ 扫描传送带",
      kicker: "ACT 05 / 05 · 独立输出把关子系统",
      title: "⑥ 输出拦截激光传送带：局部重做 vs 超限熔断",
      subtitle: "3 张大衣素材卡滑过独立于 Agent 的 ⑥ 规则扫描线：只打回违规的第 2 张，绝不让合格品陪跑浪费。",
      trace: "persistent_output",
    },
  ];

  const state = {
    report: null,
    fixtures: null,
    sources: {report: null, fixtures: null},
    loadErrors: {},
    act: "panorama",
    timers: [],
    rafId: 0,

    // Act 1 state
    panoStep: 0,
    panoPlaying: true,

    // Act 2 state
    memNegative: true,
    memLargeJson: false,
    memSwitched: false,
    naiveMisses: 1,

    // Act 3 state
    graphScene: "frozen",
    selectedTool: "allocate_stock",

    // Act 4 state
    gateCase: "pass_retry",

    // Act 5 state
    ruleCase: "repair",
    rulePhase: "idle",

    // Drawer state
    trace: "composite",
    phase: "",
    replayIdx: 0,
  };

  function clearActTimers() {
    for (const id of state.timers) clearTimeout(id);
    state.timers = [];
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function later(ms, fn) {
    const id = window.setTimeout(fn, ms);
    state.timers.push(id);
    return id;
  }

  function getToolsCatalog() {
    if (!state.fixtures?.servers) return DEFAULT_TOOLS;
    const list = [];
    for (const [server, tools] of Object.entries(state.fixtures.servers)) {
      for (const t of tools) {
        const fb = DEFAULT_TOOLS.find((d) => d.name === t.name);
        list.push({...t, server, cn: fb?.cn || t.name});
      }
    }
    return list;
  }

  function setInsight(badgeTone, badgeText, headline, pills = []) {
    const b = byId("insight-badge");
    b.className = "badge " + badgeTone;
    b.replaceChildren(el("i"), badgeText);
    byId("insight-headline").textContent = headline;
    byId("insight-pills").replaceChildren(...pills.map((p) => el("span", "insight-pill", p)));
  }

  function renderActTabs() {
    const nav = byId("act-tabs");
    nav.replaceChildren(...ACTS.map((a) => {
      const b = btn("", "act-tab");
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(a.id === state.act));
      b.append(el("span", "act-num", a.num), a.tab);
      b.addEventListener("click", () => switchAct(a.id));
      return b;
    }));
  }

  function switchAct(actId) {
    clearActTimers();
    state.act = actId;
    const meta = ACTS.find((a) => a.id === actId) || ACTS[0];
    byId("act-kicker").textContent = meta.kicker;
    byId("act-title").textContent = meta.title;
    byId("act-subtitle").textContent = meta.subtitle;
    state.trace = meta.trace;
    state.phase = "";
    state.replayIdx = 0;
    renderActTabs();
    if (actId === "panorama") mountAct1Panorama();
    else if (actId === "context") mountAct2Context();
    else if (actId === "graph") mountAct3Graph();
    else if (actId === "gates") mountAct4Gates();
    else mountAct5Rule6();
    if (state.report) renderReportDrawer();
  }

  /* ==========================================================================
     ACT 1: 全景双轨推镜头（大画幅矢量双轨动画 + 6 步推镜头焦点）
     ========================================================================== */
  const PANO_STEPS = [
    {
      short: "请求入底座拆单",
      tone: "info",
      tag: "进入 & 路由",
      headline: "复合请求进入 Harness：固化四层配置快照（锁死企业红线），V4.1 Flash 识别后由主控拆为上下两张独立子任务卡。",
      pills: ["企业红线不可覆盖", "拆成内容轨 + 投放轨"],
      focus: "entry",
    },
    {
      short: "内容轨：锁前缀与转句柄",
      tone: "success",
      tag: "前缀缓存纪律",
      headline: "上轨（内容域）：图谱 16 筛 4 锁入前缀；32 行历史素材转临时句柄；员工中途追问禁词只进尾部免压锚点（前缀 0 重建）。",
      pills: ["工具 16 → 4", "KV 前缀重建 0 次", "32 行转短句柄"],
      focus: "upper_loop",
    },
    {
      short: "内容轨：⑥ 局部打回 #2",
      tone: "danger",
      tag: "输出前拦截",
      headline: "独立子系统 ⑥ 扫描 3 套大衣初稿：抓出第 2 套漏「成分已标注」，仅将 #2 沿红色回流轨打回重跑（生成次数 1 / 2 / 1）。",
      pills: ["#1 #3 指纹保留不陪跑", "各套调用 1 / 2 / 1"],
      focus: "upper_rule6",
    },
    {
      short: "投放轨：高危挂起禁自审",
      tone: "warning",
      tag: "Approval Gate",
      headline: "下轨（投放域）：调高预算 500→1200 命中高风险分级，LangGraph interrupt 存盘挂起；发起人本人点批准被当场拒绝，必须独立主管审批。",
      pills: ["Checkpointer 存现场", "硬禁发起人自审"],
      focus: "lower_approval",
    },
    {
      short: "投放轨：恢复强校+网关",
      tone: "info",
      tag: "双重确定性校验",
      headline: "主管批准唤醒后先过「恢复前强校」（重验大衣批次仍在售未冻结），再过「权限网关」核验 scoped Key 与 Agent ∩ 员工 OBO 交集。",
      pills: ["防挂起空窗期脏写", "Agent ∩ 员工 OBO"],
      focus: "lower_gateway",
    },
    {
      short: "双轨幂等落库+回读+日志",
      tone: "success",
      tag: "提交 & 审计",
      headline: "画布与广告预算均携带幂等键写入（超时重试去重仅写 1 次）并强制回读比对；全链路事件单向滴入只追加日志，绝不回灌上下文。",
      pills: ["重试去重仅写 1 次", "平台回读 1200 一致", "EventLog 绝不回灌"],
      focus: "commit",
    },
  ];

  function mountAct1Panorama() {
    const renderTriggers = () => {
      byId("act-triggers").replaceChildren(
        (() => {
          const b = btn(state.panoPlaying ? "⏸ 暂停推镜头" : "▶ 自动推镜头", "trig-btn" + (state.panoPlaying ? " active" : ""));
          b.addEventListener("click", () => {
            state.panoPlaying = !state.panoPlaying;
            renderTriggers();
            if (state.panoPlaying) schedulePanoNext();
            else clearActTimers();
          });
          return b;
        })(),
        (() => {
          const b = btn("↺ 从头播放全链路", "trig-btn");
          b.addEventListener("click", () => {
            state.panoPlaying = true;
            setPanoStep(0);
            renderTriggers();
          });
          return b;
        })(),
      );
    };

    const svg = svgEl("svg", {viewBox: "0 0 1040 370", class: "pano-svg"});

    // Wire paths routed along clean outer rails so glowing orbs never cross over station card text
    const pEntry = svgEl("path", {d: "M 170 175 L 225 175", stroke: "#93c5fd", "stroke-width": "3", fill: "none", "stroke-dasharray": "6 5"});
    const pUp1 = svgEl("path", {d: "M 399 148 C 422 148, 422 36, 455 36 L 930 36 L 930 50", stroke: "#86efac", "stroke-width": "2.8", fill: "none", "stroke-dasharray": "7 5"});
    const pRework = svgEl("path", {d: "M 748 132 C 748 172, 544 172, 544 132", stroke: "#f43f5e", "stroke-width": "2.4", fill: "none", "stroke-dasharray": "5 4"});
    const pLow1 = svgEl("path", {d: "M 399 202 C 422 202, 422 300, 455 300 L 930 300 L 930 286", stroke: "#fcd34d", "stroke-width": "2.8", fill: "none", "stroke-dasharray": "7 5"});
    const pBridgeU1 = svgEl("line", {x1: 638, y1: 91, x2: 656, y2: 91, stroke: "#86efac", "stroke-width": "3"});
    const pBridgeU2 = svgEl("line", {x1: 840, y1: 91, x2: 858, y2: 91, stroke: "#86efac", "stroke-width": "3"});
    const pBridgeL1 = svgEl("line", {x1: 638, y1: 245, x2: 656, y2: 245, stroke: "#fcd34d", "stroke-width": "3"});
    const pBridgeL2 = svgEl("line", {x1: 840, y1: 245, x2: 858, y2: 245, stroke: "#fcd34d", "stroke-width": "3"});

    svg.append(pEntry, pUp1, pRework, pLow1, pBridgeU1, pBridgeU2, pBridgeL1, pBridgeL2);

    // One-way log drops
    for (const x of [315, 545, 725, 930]) {
      svg.append(svgEl("line", {x1: x, y1: 284, x2: x, y2: 320, stroke: "#94a3b8", "stroke-width": "1.6", "stroke-dasharray": "3 4"}));
    }

    const boxes = {};
    function makeStation(key, x, y, w, h, title, line1, line2, fill, stroke, stepIdx) {
      const g = svgEl("g", {style: "cursor:pointer"});
      const r = svgEl("rect", {x, y, width: w, height: h, rx: 12, fill, stroke, "stroke-width": "2"});
      const t1 = svgEl("text", {x: x + 14, y: y + 25, "font-size": "13", "font-weight": "800", fill: fill === "#103d99" ? "#ffffff" : "#0f1c2e"}, title);
      const t2 = svgEl("text", {x: x + 14, y: y + 46, "font-size": "11.5", fill: fill === "#103d99" ? "#dbeafe" : "#334155"}, line1);
      const t3 = svgEl("text", {x: x + 14, y: y + 65, "font-size": "11", "font-weight": "700", fill: fill === "#103d99" ? "#93c5fd" : "#165dff"}, line2);
      g.append(r, t1, t2, t3);
      g.addEventListener("click", () => {
        state.panoPlaying = false;
        renderTriggers();
        setPanoStep(stepIdx);
      });
      boxes[key] = r;
      svg.append(g);
    }

    makeStation("prompt", 18, 134, 152, 82, "💬 员工复合请求", "出 3 套大衣素材", "日预算 500 调到 1200", "#ffffff", "#cbd5e1", 0);
    makeStation("entry", 225, 126, 174, 98, "🧭 Harness 入口与路由", "固化4层配置快照", "Flash分流 → 主控拆双单", "#103d99", "#165dff", 0);

    // Upper track stations
    makeStation("upper_loop", 450, 50, 188, 82, "🔒 内容域 Loop 推理", "16筛4锁前缀 · 32行转句柄", "追问禁词进锚点 (0重建)", "#ffffff", "#93c5fd", 1);
    makeStation("upper_rule6", 656, 50, 184, 82, "🛡️ ⑥ 输出拦截引擎", "#1 #3 合规锁定保留", "↺ 仅打回 #2 补成分标签", "#ffffff", "#fda4af", 2);
    makeStation("upper_out", 858, 50, 164, 82, "✅ 写画布 & 回读", "过权限网关写库", "生成调用 1 / 2 / 1 ✓", "#f0fdf4", "#6ee7b7", 5);

    // Lower track stations
    makeStation("lower_approval", 450, 204, 188, 82, "⏸ Approval Gate", "高危 interrupt 挂起存盘", "拒本人自审 · 等主管批准", "#ffffff", "#fcd34d", 3);
    makeStation("lower_gateway", 656, 204, 184, 82, "🔍 恢复强校 + 权限网关", "重验大衣批次仍在售", "scopedKey + Agent∩OBO", "#ffffff", "#93c5fd", 4);
    makeStation("lower_out", 858, 204, 164, 82, "🗄️ 幂等写 & 回读", "超时重试仅写 1 次", "平台回读 1200 一致 ✓", "#f0fdf4", "#6ee7b7", 5);

    // Rework callout label
    svg.append(svgEl("text", {x: 638, y: 184, "text-anchor": "middle", "font-size": "11", "font-weight": "700", fill: "#e11d48"}, "↺ 局部重做回流轨（#1 #3 不陪跑）"));

    // Bottom EventLog bar
    const logG = svgEl("g", {});
    logG.append(
      svgEl("rect", {x: 225, y: 318, width: 797, height: 40, rx: 10, fill: "#0f1c2e"}),
      svgEl("text", {x: 245, y: 343, "font-size": "12", "font-weight": "800", fill: "#f8fafc"}, "📜 只追加事件日志 EventLog"),
      svgEl("text", {x: 455, y: 343, "font-size": "11.5", fill: "#94a3b8"}, "单向采集全链路快照用于单步回放与离线受控进化 — 绝不回灌进模型上下文"),
    );
    svg.append(logG);

    // Animated traveling orbs driven by rAF
    const orbEntry = svgEl("circle", {r: 7, fill: "#165dff", stroke: "#ffffff", "stroke-width": "2"});
    const orbUpper = svgEl("circle", {r: 7, fill: "#0d8a56", stroke: "#ffffff", "stroke-width": "2"});
    const orbRework = svgEl("circle", {r: 6, fill: "#e11d48", stroke: "#ffffff", "stroke-width": "2"});
    const orbLower = svgEl("circle", {r: 7, fill: "#d97706", stroke: "#ffffff", "stroke-width": "2"});
    svg.append(orbEntry, orbUpper, orbRework, orbLower);

    const stepWrap = el("div", "pano-steps");
    byId("stage-mount").replaceChildren(el("div", "pano-box", svg, stepWrap));

    function setOrbAlong(orb, pathNode, progress) {
      try {
        const len = pathNode.getTotalLength();
        const pt = pathNode.getPointAtLength(progress * len);
        orb.setAttribute("cx", pt.x.toFixed(1));
        orb.setAttribute("cy", pt.y.toFixed(1));
      } catch {
        // Ignore if detached
      }
    }

    const startTs = performance.now();
    function tickOrbs(now) {
      const elapsed = (now - startTs) / 1000;
      setOrbAlong(orbEntry, pEntry, (elapsed * 0.7) % 1);
      setOrbAlong(orbUpper, pUp1, (elapsed * 0.28) % 1);
      setOrbAlong(orbRework, pRework, (elapsed * 0.55) % 1);
      setOrbAlong(orbLower, pLow1, (elapsed * 0.28 + 0.15) % 1);
      state.rafId = requestAnimationFrame(tickOrbs);
    }
    state.rafId = requestAnimationFrame(tickOrbs);

    function schedulePanoNext() {
      clearTimeout(state.timers[0]);
      state.timers = [];
      if (!state.panoPlaying) return;
      later(3200, () => {
        if (!state.panoPlaying || state.act !== "panorama") return;
        setPanoStep((state.panoStep + 1) % PANO_STEPS.length);
      });
    }

    function setPanoStep(idx) {
      state.panoStep = idx;
      const step = PANO_STEPS[idx];
      setInsight(step.tone, step.tag, step.headline, step.pills);

      // Highlight active station box
      const focusMap = {
        entry: ["prompt", "entry"],
        upper_loop: ["upper_loop"],
        upper_rule6: ["upper_rule6"],
        lower_approval: ["lower_approval"],
        lower_gateway: ["lower_gateway"],
        commit: ["upper_out", "lower_out"],
      };
      const activeKeys = new Set(focusMap[step.focus] || []);
      for (const [k, rectNode] of Object.entries(boxes)) {
        const isF = activeKeys.has(k);
        rectNode.setAttribute("stroke-width", isF ? "3.6" : "1.8");
        if (k !== "entry") {
          rectNode.setAttribute("stroke", isF ? "#165dff" : "#cbd5e1");
        }
      }

      stepWrap.replaceChildren(...PANO_STEPS.map((st, i) => {
        const b = btn("", "pano-step" + (i === idx ? " active" : ""));
        b.append(el("small", "", "镜头 0" + (i + 1)), st.short);
        b.addEventListener("click", () => {
          state.panoPlaying = false;
          renderTriggers();
          setPanoStep(i);
        });
        return b;
      }));

      if (state.panoPlaying) schedulePanoNext();
    }

    renderTriggers();
    setPanoStep(state.panoStep);
  }

  /* ==========================================================================
     ACT 2: 上下文内存条正反同屏碰撞实验
     ========================================================================== */
  function mountAct2Context() {
    function renderStage(lastAction = "init") {
      byId("act-triggers").replaceChildren(
        (() => {
          const b = btn((state.memNegative ? "✓ " : "⚡ ") + "追问：「不要提某竞品」", "trig-btn" + (state.memNegative ? " active" : ""));
          b.addEventListener("click", () => {
            state.memNegative = !state.memNegative;
            if (state.memNegative) state.naiveMisses += 1;
            renderStage("negative");
          });
          return b;
        })(),
        (() => {
          const b = btn((state.memLargeJson ? "✓ " : "📦 ") + "吐回 32 行历史素材大 JSON", "trig-btn" + (state.memLargeJson ? " active tone-amber" : ""));
          b.addEventListener("click", () => {
            state.memLargeJson = !state.memLargeJson;
            renderStage("large_json");
          });
          return b;
        })(),
        (() => {
          const b = btn((state.memSwitched ? "✓ " : "🔀 ") + "切换至投放域子任务卡", "trig-btn" + (state.memSwitched ? " active tone-green" : ""));
          b.addEventListener("click", () => {
            state.memSwitched = !state.memSwitched;
            if (state.memSwitched) state.naiveMisses += 1;
            renderStage("switch_task");
          });
          return b;
        })(),
        (() => {
          const b = btn("↺ 复位初始状态", "trig-btn");
          b.addEventListener("click", () => {
            state.memNegative = false;
            state.memLargeJson = false;
            state.memSwitched = false;
            state.naiveMisses = 0;
            renderStage("reset");
          });
          return b;
        })(),
      );

      // Compute dynamic window usage & cache status
      const naiveUsage = 42 + (state.memNegative ? 6 : 0) + (state.memLargeJson ? 46 : 0);
      const harnessUsage = 24 + (state.memNegative ? 3 : 0) + (state.memLargeJson ? 7 : 0);
      const shatterNow = lastAction === "negative" && state.memNegative;
      const harnessRebuilds = state.memSwitched ? 1 : 0;
      const prefixHash = state.memSwitched ? "94b8c12e…f091" : "61e037f0…a200";

      // Top Lane: Naive Bare Agent
      const naiveSegs = [];
      if (state.memNegative) {
        naiveSegs.push(el("div", "mem-seg seg-intruder", {style: "flex:0.9"},
          el("strong", "", "⚡ 新拼入开头"),
          el("span", "", "“不要提某竞品”"),
          el("code", "", "字节右移!")));
      }
      const shatterCls = shatterNow ? " seg-shatter" : "";
      naiveSegs.push(
        el("div", "mem-seg" + shatterCls, {style: "flex:1"},
          el("strong", "", "System 规则与角色"),
          el("span", "", "每次重排文本"),
          el("code", "", shatterNow ? "CACHE MISS ✕" : "易被冲淡")),
        el("div", "mem-seg" + shatterCls, {style: "flex:1.5"},
          el("strong", "", "全量 16 个工具 Schema"),
          el("span", "", "无关工具全塞入窗口"),
          el("code", "", shatterNow ? "全量重算 ✕" : "稀释注意力")),
      );
      if (state.memLargeJson) {
        naiveSegs.push(el("div", "mem-seg seg-bloat",
          el("strong", "", "💥 32 行历史素材原始 JSON 全文直塞"),
          el("span", "", "瞬间吞噬大半窗口，早期合规红线注意力被严重稀释"),
          el("code", "", "窗口暴涨 +46%")));
      }
      naiveSegs.push(el("div", "mem-seg" + shatterCls, {style: "flex:0.95"},
        el("strong", "", "多轮原始对话"),
        el("span", "", "粗暴截断易丢主键"),
        el("code", "", "无免压保护")));

      naiveSegs.forEach((n, idx) => {
        if (idx === 0 && state.memNegative) n.style.flex = "0.95";
      });

      const naiveLane = el("div", "mem-lane lane-naive" + (shatterNow || state.memLargeJson ? " is-shattered" : ""),
        el("div", "lane-top",
          el("div", "lane-title",
            badge("danger", "反面对比"),
            el("strong", "", "传统裸 Agent：改写开头提示词 + 全量工具 + 大返回原文直塞")),
          el("div", "lane-stats",
            el("span", "stat-chip bad", "前缀失效重算：" + state.naiveMisses + " 次"),
            el("span", "stat-chip " + (naiveUsage > 80 ? "bad" : ""), "窗口占用：" + naiveUsage + "%"))),
        el("div", "mem-bar", ...naiveSegs),
      );

      // Bottom Lane: Guanhai Harness
      const prefixVault = el("div", "prefix-vault" + (lastAction === "negative" ? " shimmer-hit" : "") + (state.memSwitched ? " rebuilt-once" : ""),
        el("span", "vault-badge", state.memSwitched ? "🔓 子任务切换 · 受控重建 1 次" : "🔒 前缀铁锁区 · 字节序列 100% 不变"),
        el("div", "mem-seg", {style: "flex:0.9;margin-top:8px"},
          el("strong", "", "1. 全局红线"),
          el("span", "", "企业底座不可覆盖"),
          el("code", "", "Locked")),
        el("div", "mem-seg", {style: "flex:0.95;margin-top:8px"},
          el("strong", "", state.memSwitched ? "2. 投放域 Profile" : "2. 内容域 Profile"),
          el("span", "", "职责与输出契约"),
          el("code", "", "Locked")),
        el("div", "mem-seg", {style: "flex:1.15;margin-top:8px;background:#ecfdf5;border-color:#6ee7b7"},
          el("strong", "", state.memSwitched ? "3. 仅挂 3 投放工具" : "3. 仅挂 4 内容工具"),
          el("span", "", "图谱按实体+状态筛出"),
          el("code", "", "Hash " + prefixHash)),
      );

      const tailSegs = [
        el("div", "mem-seg seg-anchor" + (lastAction === "negative" ? " pop" : ""), {style: "flex:1.25"},
          el("strong", "", "📌 免压锚点 (置顶)"),
          el("span", "", state.memNegative ? "SKU-COAT｜禁提：某竞品" : "SKU-COAT-DEMO｜目标锁定"),
          el("code", "", "永不参与压缩")),
      ];
      if (state.memLargeJson) {
        tailSegs.push(el("div", "mem-seg seg-handle", {style: "flex:1.15"},
          el("strong", "", "📦 句柄 hdl_mat_32"),
          el("span", "", "32行落盘 → 仅留摘要+2样本"),
          el("code", "", "可按需分页读取")));
      } else {
        tailSegs.push(el("div", "mem-seg", {style: "flex:1"},
          el("strong", "", "条目摘要 & 任务笔记"),
          el("span", "", "L1/L2/L3 增量维护"),
          el("code", "", "不整段重写")));
      }
      tailSegs.push(el("div", "mem-seg", {style: "flex:0.9"},
        el("strong", "", "最近 K 轮 + 当次输入"),
        el("span", "", "记忆简报 & 事实卡"),
        el("code", "", "尾部按步追加")));

      const harnessLane = el("div", "mem-lane lane-harness is-hit",
        el("div", "lane-top",
          el("div", "lane-title",
            badge("success", "观海 Harness"),
            el("strong", "", "严格前后端切分：前缀在一个子任务周期内铁锁保缓存，一切动态变化后置入尾部")),
          el("div", "lane-stats",
            el("span", "stat-chip " + (harnessRebuilds ? "warn" : "good"), "本子任务前缀重建：" + harnessRebuilds + " 次"),
            el("span", "stat-chip good", "窗口占用：仅 " + harnessUsage + "%"))),
        el("div", "mem-bar", prefixVault, el("div", "tail-bay", ...tailSegs)),
      );

      // Apply flex styles cleanly
      for (const seg of [...naiveLane.querySelectorAll(".mem-seg"), ...harnessLane.querySelectorAll(".mem-seg")]) {
        if (!seg.style.flex && !seg.classList.contains("seg-bloat")) seg.style.flex = "1";
      }

      byId("stage-mount").replaceChildren(el("div", "mem-arena", naiveLane, harnessLane));

      if (lastAction === "large_json" && state.memLargeJson) {
        setInsight("success", "大返回句柄卸载", "32 行历史素材未直接塞入消息流，而是落入临时存储并向尾部注入短句柄 + 2 条样本，窗口水位稳控在 34%。", ["传统占用 94% vs Harness 34%", "支持凭句柄按需分页"]);
      } else if (lastAction === "switch_task" && state.memSwitched) {
        setInsight("warning", "跨子任务受控重建", "只有在主控切换到另一张子任务卡（或图谱沿边补挂新工具）时，Harness 才受控重建 1 次前缀并清空旧子任务尾部。", ["单子任务内 0 重建", "切子任务受控重建 1 次"]);
      } else {
        setInsight("success", "KV 前缀缓存铁律", "员工中途补充「不要提某竞品」直接飞入尾部置顶的【免压锚点】：既防止长对话压缩遗忘，又保证前缀字节 0 改动！", ["前缀 Hash 纹丝不动", "免压锚点置顶防遗忘"]);
      }
    }

    renderStage("negative");
  }

  /* ==========================================================================
     ACT 3: 能力图谱 16 节点筛选与状态沿边生长（真实 SVG 节点连线拓扑图）
     ========================================================================== */
  const GRAPH_SCENES = {
    content: {
      btn: "🎨 做大衣素材（16 筛 4）",
      entity: "sku",
      stateNode: "content_pending",
      profile: "内容域 Profile",
      locked: ["read_sku", "list_material_history", "save_canvas", "read_canvas"],
      added: [],
      handover: [],
      rebuilds: 0,
      headline: "按「商品 SKU + 待生成素材 + 内容域 Profile」三条件求交，16 个原子工具精准点亮 4 盏绿灯锁入前缀，其余 12 个静默不占窗口。",
      pills: ["挂载 4 / 16 工具", "前缀重建 0 次"],
    },
    stock_ok: {
      btn: "🟢 查库存：返回正常（0 扩边）",
      entity: "sku",
      stateNode: "inventory_pending",
      profile: "内容域 Profile",
      locked: ["read_sku", "check_inventory"],
      added: [],
      handover: [],
      rebuilds: 0,
      headline: "核查库存初始仅挂 2 个只读工具；MCP 返回「库存正常在售」，无需扩展新工具，前缀保持 0 重建直接完成。",
      pills: ["最小化初始挂载 2 / 16", "前缀重建 0 次"],
    },
    frozen: {
      btn: "🧊 查库存：返回「已冻结」（沿边生长+转派）",
      entity: "sku",
      stateNode: "inventory_frozen",
      profile: "内容域 Profile",
      locked: ["read_sku", "check_inventory"],
      added: ["list_alternative_batches", "load_presale_guidelines"],
      handover: ["allocate_stock"],
      rebuilds: 1,
      headline: "check_inventory 返回「库存已冻结」触发沿边 1~2 跳检索：本域补挂 2 个蓝色工具（受控重建前缀 1 次），跨供应链高危写 allocate_stock 撞域边界墙转交主控派发！",
      pills: ["+2 本域工具动态补挂", "1 跨域写工具安全转派", "受控重建 1 次"],
    },
    budget: {
      btn: "💰 调广告预算（筛 3 投放工具）",
      entity: "ad_group",
      stateNode: "budget_pending",
      profile: "投放域 Profile",
      locked: ["adjust_ad_budget", "read_ad_group", "read_ad_delivery"],
      added: [],
      handover: [],
      rebuilds: 0,
      headline: "投放增长域接手广告组实体与「待调整预算」状态，精准筛出 3 个外部平台投放工具，完全隔离商品与画布写工具。",
      pills: ["投放域独立挂载 3 / 16", "读写职责物理隔离"],
    },
  };

  function mountAct3Graph() {
    const tools = getToolsCatalog();

    function renderGraphScene() {
      const sc = GRAPH_SCENES[state.graphScene];

      byId("act-triggers").replaceChildren(...Object.entries(GRAPH_SCENES).map(([id, cfg]) => {
        const tone = id === "frozen" ? " tone-amber" : "";
        const b = btn(cfg.btn, "trig-btn" + (state.graphScene === id ? " active" + tone : ""));
        b.addEventListener("click", () => {
          state.graphScene = id;
          state.selectedTool = cfg.handover[0] || cfg.added[0] || cfg.locked[0];
          renderGraphScene();
        });
        return b;
      }));

      const svg = svgEl("svg", {viewBox: "0 0 924 410", class: "topo-svg"});

      // Column headers inside SVG
      svg.append(
        svgEl("text", {x: 74, y: 24, "text-anchor": "middle", "font-size": "11.5", "font-weight": "800", fill: "#64748b"}, "① 业务实体"),
        svgEl("text", {x: 235, y: 24, "text-anchor": "middle", "font-size": "11.5", "font-weight": "800", fill: "#64748b"}, "② 当前状态边"),
        svgEl("text", {x: 625, y: 24, "text-anchor": "middle", "font-size": "11.5", "font-weight": "800", fill: "#64748b"}, "③ 4 个共享 MCP Server · 16 个原子工具节点（点击任意节点看四类边）"),
      );

      const entities = [
        {id: "sku", label: "商品 SKU", sub: "SKU-COAT-DEMO", y: 120},
        {id: "ad_group", label: "广告组", sub: "AD-GROUP-DEMO", y: 235},
        {id: "buyer", label: "买家 / 素材", sub: "其余关联实体", y: 340},
      ];

      const states = [
        {id: "content_pending", label: "待生成素材", y: 82},
        {id: "inventory_pending", label: "待核查库存", y: 162},
        {id: "inventory_frozen", label: "⚡ 库存已冻结!", y: 244},
        {id: "budget_pending", label: "待调整预算", y: 328},
      ];

      const lockedSet = new Set(sc.locked);
      const addedSet = new Set(sc.added);
      const handoverSet = new Set(sc.handover);

      // Compute tool positions in 4 server rows x 4 columns with generous right margin
      const serversOrder = ["product_inventory", "multimodal_kb", "customer_canvas", "external_platform"];
      const toolCoords = new Map();

      serversOrder.forEach((srv, rowIdx) => {
        const laneY = 40 + rowIdx * 91;
        svg.append(
          svgEl("rect", {x: 346, y: laneY, width: 562, height: 80, rx: 11, fill: "#f8fafc", stroke: "#e2e8f0", "stroke-width": "1.2"}),
          svgEl("text", {x: 358, y: laneY + 16, "font-size": "10", "font-weight": "800", fill: "#64748b"}, SERVER_CN[srv]),
        );
        const srvTools = tools.filter((t) => t.server === srv);
        srvTools.forEach((t, colIdx) => {
          const tx = 358 + colIdx * 136;
          const ty = laneY + 26;
          toolCoords.set(t.name, {x: tx, y: ty, w: 126, h: 44, laneCorridorY: laneY + 21, tool: t});
        });
      });

      // Draw edges from Entity -> Active State -> Server corridor -> Tool top port (never crosses sibling card text!)
      const activeEnt = entities.find((e) => e.id === sc.entity);
      const activeSt = states.find((s) => s.id === sc.stateNode);

      if (activeEnt && activeSt) {
        const d1 = `M 134 ${activeEnt.y} C 156 ${activeEnt.y}, 156 ${activeSt.y}, 176 ${activeSt.y}`;
        svg.append(svgEl("path", {d: d1, fill: "none", stroke: "#165dff", "stroke-width": "2.6"}));
      }

      const animatedEdges = [];
      for (const [tName, box] of toolCoords.entries()) {
        const isL = lockedSet.has(tName);
        const isA = addedSet.has(tName);
        const isH = handoverSet.has(tName);
        if (!isL && !isA && !isH) continue;
        const stroke = isH ? "#d97706" : isA ? "#165dff" : "#0d8a56";
        const sx = 296;
        const sy = activeSt ? activeSt.y : 160;
        const cy = box.laneCorridorY;
        const tx = box.x + box.w / 2;
        const ty = box.y;
        const d = `M ${sx} ${sy} C 322 ${sy}, 324 ${cy}, 352 ${cy} L ${tx - 8} ${cy} Q ${tx} ${cy} ${tx} ${ty}`;
        const p = svgEl("path", {
          d,
          fill: "none",
          stroke,
          "stroke-width": isA || isH ? "2.3" : "2",
          "stroke-dasharray": isH ? "6 4" : isA ? "7 4" : "none",
        });
        svg.append(p);
        animatedEdges.push({path: p, color: stroke});
      }

      // Draw Entity nodes
      for (const ent of entities) {
        const active = ent.id === sc.entity;
        svg.append(
          svgEl("rect", {x: 16, y: ent.y - 26, width: 118, height: 52, rx: 10, fill: active ? "#103d99" : "#ffffff", stroke: active ? "#165dff" : "#cbd5e1", "stroke-width": active ? "2.2" : "1.4"}),
          svgEl("text", {x: 75, y: ent.y - 4, "text-anchor": "middle", "font-size": "12", "font-weight": "800", fill: active ? "#ffffff" : "#475569"}, ent.label),
          svgEl("text", {x: 75, y: ent.y + 14, "text-anchor": "middle", "font-size": "9.5", fill: active ? "#bfdbfe" : "#94a3b8"}, ent.sub),
        );
      }

      // Draw State nodes
      for (const st of states) {
        const active = st.id === sc.stateNode;
        const frozenHit = active && st.id === "inventory_frozen";
        svg.append(
          svgEl("rect", {
            x: 176, y: st.y - 22, width: 120, height: 44, rx: 22,
            fill: frozenHit ? "#fff7ed" : active ? "#eaf2ff" : "#ffffff",
            stroke: frozenHit ? "#ea580c" : active ? "#165dff" : "#cbd5e1",
            "stroke-width": active ? "2.4" : "1.3",
          }),
          svgEl("text", {
            x: 236, y: st.y + 4, "text-anchor": "middle", "font-size": "11.5", "font-weight": "800",
            fill: frozenHit ? "#c2410c" : active ? "#1d4ed8" : "#64748b",
          }, st.label),
        );
      }

      // Draw 16 Tool capsules
      for (const [tName, box] of toolCoords.entries()) {
        const isL = lockedSet.has(tName);
        const isA = addedSet.has(tName);
        const isH = handoverSet.has(tName);
        const isSelected = state.selectedTool === tName;
        const activeAny = isL || isA || isH;

        const fill = isH ? "#fffbeb" : isA ? "#eff6ff" : isL ? "#ecfdf5" : "#ffffff";
        const stroke = isH ? "#d97706" : isA ? "#165dff" : isL ? "#0d8a56" : "#d5e0ee";
        const g = svgEl("g", {style: "cursor:pointer", opacity: activeAny || isSelected ? "1" : "0.38"});
        g.append(
          svgEl("rect", {
            x: box.x, y: box.y, width: box.w, height: box.h, rx: 8,
            fill, stroke,
            "stroke-width": isSelected ? "2.8" : activeAny ? "2" : "1.2",
          }),
          svgEl("text", {
            x: box.x + 8, y: box.y + 17, "font-size": "11", "font-weight": "800",
            fill: isH ? "#b45309" : isA ? "#1d4ed8" : isL ? "#065f46" : "#334155",
          }, box.tool.cn),
          svgEl("text", {
            x: box.x + 8, y: box.y + 33, "font-size": "9.5", fill: "#64748b",
          }, isH ? "📤 跨域转派主控" : isA ? "➕ 沿边补挂" : isL ? "🔒 锁入前缀" : tName),
        );
        g.addEventListener("click", () => {
          state.selectedTool = tName;
          renderGraphScene();
        });
        svg.append(g);
      }

      // Animated current particles along active graph edges
      clearActTimers();
      const particles = animatedEdges.map((edge) => {
        const c = svgEl("circle", {r: 4.8, fill: edge.color, stroke: "#ffffff", "stroke-width": "1.5"});
        svg.append(c);
        return {...edge, circle: c};
      });
      const t0 = performance.now();
      const stepParticles = (now) => {
        const p = ((now - t0) / 1400) % 1;
        for (const item of particles) {
          try {
            const len = item.path.getTotalLength();
            const pt = item.path.getPointAtLength(p * len);
            item.circle.setAttribute("cx", pt.x.toFixed(1));
            item.circle.setAttribute("cy", pt.y.toFixed(1));
          } catch {
            // ignore
          }
        }
        state.rafId = requestAnimationFrame(stepParticles);
      };
      state.rafId = requestAnimationFrame(stepParticles);

      // Right Side Panel: Mounted Prefix Slot + Selected Tool 4-Edge Inspector
      const inspected = tools.find((t) => t.name === state.selectedTool) || tools[0];
      const fmt = (arr) => (arr || []).map((v) => ENUM_CN[v] || v).join("、");

      const mountedPills = [
        ...sc.locked.map((n) => el("div", "mounted-pill", el("span", "mono", n), el("span", "", "🔒 锁入前缀"))),
        ...sc.added.map((n) => el("div", "mounted-pill added", el("span", "mono", n), el("span", "", "➕ 沿边补挂"))),
        ...sc.handover.map((n) => el("div", "mounted-pill handover", el("span", "mono", n), el("span", "", "📤 交主控转派"))),
      ];

      const side = el("div", "topo-side",
        el("div", "side-card",
          el("h3", "", sc.profile + " · 当前挂载结果（重建 " + sc.rebuilds + " 次）"),
          el("div", "mounted-list", ...mountedPills)),
        el("div", "side-card",
          el("h3", "", "🔎 节点 Manifest 四类边：" + inspected.cn),
          el("div", "tool-inspect",
            el("div", "", el("span", "muted", "原子工具名"), el("code", "", inspected.name)),
            el("div", "", el("span", "muted", "归属业务域"), el("strong", "", DOMAIN_CN[inspected.domain] || inspected.domain)),
            el("div", "", el("span", "muted", "作用实体边"), el("span", "", fmt(inspected.target_entities))),
            el("div", "", el("span", "muted", "前置状态边"), el("span", "", fmt(inspected.precondition_states))),
            el("div", "", el("span", "muted", "产出状态边"), el("span", "", fmt(inspected.output_states))),
            el("div", "", el("span", "muted", "风险分级"), el("strong", "", RISK_CN[inspected.risk_level] || inspected.risk_level)))),
      );

      byId("stage-mount").replaceChildren(
        el("div", "graph-stage-grid",
          el("div", "topo-canvas-wrap", svg),
          side),
      );

      setInsight(state.graphScene === "frozen" ? "warning" : "success", "图谱原子路由", sc.headline, sc.pills);
      syncDrawerGraphHighlight(sc.locked, sc.added, sc.handover);
    }

    renderGraphScene();
  }

  /* ==========================================================================
     ACT 4: 四道治理硬闸门闯关轨道（物理弹球闯关 + 幂等双球去重演示）
     ========================================================================== */
  const GATE_CASES = {
    pass_retry: {
      btn: "✅ 主管批准 + 超时连发 2 次（看幂等回读）",
      btnTone: " tone-green",
      actor: "投放员工",
      stopAt: 5,
      deflect: false,
      dualOrb: true,
      orbColor: "#0d8a56",
      gStates: [
        ["g-pass", "✓ 具备 ads:write"],
        ["g-pass", "✓ 独立主管已批"],
        ["g-pass", "✓ 批次 v1 仍在售"],
        ["g-pass", "✓ Agent∩OBO 放行"],
      ],
      budget: "1200",
      writes: "1 次（重试已去重）",
      readback: "1200 一致 ✓",
      updated: true,
      chuteTitle: "🛟 边界 Agent 待命（本次合规直通，无需善后介入）",
      chuteDesc: "请求 #1 落库后模拟网络超时重发 #2：相同幂等键直接命中首次回执，绝不重复扣改预算！",
      headline: "四道闸门接力放行！模拟网络超时重发第 2 颗请求球时，MCP 幂等账本直接去重（真实写库仍为 1 次），并独立回读确认 1200 生效。",
      pills: ["超时重试仅写 1 次", "写后必回读核验"],
    },
    early_profile: {
      btn: "🛑 只读助理调预算（看闸 01 早拦）",
      btnTone: " tone-danger",
      actor: "只读助理",
      stopAt: 1,
      deflect: true,
      dualOrb: false,
      orbColor: "#c81e3a",
      gStates: [
        ["g-block", "✕ 缺写权限当场拦!"],
        ["g-skip", "未进入 (0次打扰)"],
        ["g-skip", "未进入"],
        ["g-skip", "未进入"],
      ],
      budget: "500",
      writes: "0 次",
      readback: "未触发",
      updated: false,
      chuteTitle: "🛟 边界 Agent 已接住：降级生成《预算调整申请草稿》（downgrade）",
      chuteDesc: "在闸 01 当场截停，后面 Approval Gate 审批挂起次数 = 0，彻底杜绝无权账号向主管刷屏发垃圾审批单！",
      headline: "能早拦绝不往后拖！只读助理在第一道门（Profile）即被弹入边界 Agent 转成申请草稿，主管受到的无效审批打扰为 0 次。",
      pills: ["主管审批打扰 0 次", "外部写库 0 次"],
    },
    self_approve: {
      btn: "🚫 发起人自己点批准（看闸 02 禁自审）",
      btnTone: " tone-danger",
      actor: "投放员工自审",
      stopAt: 2,
      deflect: false,
      dualOrb: false,
      orbColor: "#c81e3a",
      gStates: [
        ["g-pass", "✓ 具备 ads:write"],
        ["g-block", "✕ 硬禁本人自审!"],
        ["g-skip", "挂起等待中"],
        ["g-skip", "未进入"],
      ],
      budget: "500",
      writes: "0 次",
      readback: "未触发",
      updated: false,
      chuteTitle: "⏸ 线程保持 Checkpointer 持久化挂起，等待独立主管角色审批",
      chuteDesc: "Approval Gate 代码级校验 approver ≠ initiator，发起人自己点同意直接返回 self_approval_forbidden。",
      headline: "高危操作挂起后，发起人尝试自己点批准被闸 02 硬性驳回，线程继续安全挂起在 Checkpointer 中，外部预算零改动。",
      pills: ["代码级硬禁自审", "预算保持 500"],
    },
    stale_batch: {
      btn: "🧊 审批期批次突然冻结（看闸 03 阻断）",
      btnTone: " tone-danger",
      actor: "投放员工+主管批",
      stopAt: 3,
      deflect: true,
      dualOrb: false,
      orbColor: "#c81e3a",
      gStates: [
        ["g-pass", "✓ 具备 ads:write"],
        ["g-pass", "✓ 主管已点批准"],
        ["g-block", "✕ 批次v1→v2已冻结!"],
        ["g-skip", "已阻断写入"],
      ],
      budget: "500",
      writes: "0 次",
      readback: "已阻断",
      updated: false,
      chuteTitle: "🛟 边界 Agent 已接住：触发重评告警（reassess），通知先解冻或换批次",
      chuteDesc: "就算主管点了同意，审批等待空窗期里大衣库存被冻结改版，闸 03 恢复前强校也会在落库前最后一秒煞住车！",
      headline: "防住「审批空窗期」灾难！主管批准后唤醒前，闸 03 重查实时状态发现大衣批次已冻结（v1→v2），立即阻断盲目加预算。",
      pills: ["防过时审批单盲写", "预算稳守 500 / 写库 0 次"],
    },
    obo_site: {
      btn: "🌐 异站员工调本站预算（看闸 04 交集拦）",
      btnTone: " tone-danger",
      actor: "异站投放员工",
      stopAt: 4,
      deflect: true,
      dualOrb: false,
      orbColor: "#c81e3a",
      gStates: [
        ["g-pass", "✓ 角色有 ads:write"],
        ["g-pass", "✓ 审批通过"],
        ["g-pass", "✓ 批次在售"],
        ["g-block", "✕ OBO 站点无交集!"],
      ],
      budget: "500",
      writes: "0 次",
      readback: "已拦截",
      updated: false,
      chuteTitle: "🛟 边界 Agent 已接住：终止跨站点越权调用并记录审计（terminate）",
      chuteDesc: "实际可执行权限 = Agent 作用域 ∩ 发起员工 OBO 令牌（demo_other_shop ∩ demo_shop = ∅），所有读写必过此关！",
      headline: "最后一道铁门：哪怕 Agent 本身有权限，只要与发起员工 OBO 令牌的站点交集为空，闸 04 确定性权限网关照样一票否决！",
      pills: ["Agent 作用域 ∩ 员工 OBO", "防借 Agent 跨站越权"],
    },
  };

  function mountAct4Gates() {
    function launchCase() {
      clearActTimers();
      const cfg = GATE_CASES[state.gateCase];

      byId("act-triggers").replaceChildren(...Object.entries(GATE_CASES).map(([id, item]) => {
        const b = btn(item.btn, "trig-btn" + (state.gateCase === id ? " active" + item.btnTone : ""));
        b.addEventListener("click", () => {
          state.gateCase = id;
          launchCase();
        });
        return b;
      }));

      const fillBar = el("div", "rail-line-fill");
      const orb1 = el("div", "rail-orb", "1");
      const orb2 = el("div", "rail-orb orb-2", "2");
      orb2.hidden = !cfg.dualOrb;

      const gateSpecs = [
        ["闸 01", "Profile 前置早拦", "调工具前先验写权限"],
        ["闸 02", "Approval Gate", "interrupt 挂起 · 禁自审"],
        ["闸 03", "恢复前强校", "唤醒重验批次版本与状态"],
        ["闸 04", "权限网关硬校验", "scopedKey + Agent∩OBO"],
      ];

      const pillars = gateSpecs.map(([code, title, desc]) =>
        el("div", "gate-pillar",
          el("div", "", el("span", "g-code", code), el("h3", "", title), el("p", "", desc)),
          el("div", "gate-shutter", "待命检测…")));

      const ledger = el("div", "ledger-dest",
        el("div", "",
          el("span", "mono", "🗄️ 外部平台幂等账本"),
          el("div", "ledger-num", "500"),
          el("small", "", "广告组日预算（演示假设）")),
        el("div", "",
          el("div", "ledger-row", el("span", "", "真实写库"), el("strong", "mono", "0 次")),
          el("div", "ledger-row", el("span", "", "平台回读"), el("strong", "mono", "—"))));

      const chute = el("div", "boundary-chute",
        el("div", "",
          el("strong", "", "🛟 边界 Agent 柔性善后滑槽（不做权限判决，专管被拦后的五种出路）"),
          el("p", "muted", "正在发射请求球穿过治理轨道…")),
        badge("warning", "实时监控中"));

      const rail = el("div", "track-rail",
        el("div", "launcher-card",
          badge("info", cfg.actor),
          el("h3", "", "调预算 → 1200"),
          el("p", "muted", "携带幂等键与 OBO")),
        ...pillars,
        ledger,
      );

      const trackBox = el("div", "gauntlet-track-box",
        el("div", "rail-line", fillBar),
        orb1,
        orb2,
        rail,
      );

      byId("stage-mount").replaceChildren(el("div", "gauntlet-arena", trackBox, chute));

      // Animate ball rolling along percentage stops (dock cleanly at ledger left edge so numbers are never covered)
      const stopPercents = {1: "23%", 2: "41%", 3: "59%", 4: "77%", 5: "84.5%"};
      const fillPercents = {1: "14%", 2: "36%", 3: "58%", 4: "80%", 5: "100%"};

      later(70, () => {
        orb1.style.left = stopPercents[cfg.stopAt];
        orb1.style.background = cfg.orbColor;
        if (cfg.dualOrb) {
          orb1.style.top = "38%";
          orb2.style.left = "84.5%";
          orb2.style.top = "63%";
          orb2.style.background = "#165dff";
        }
        fillBar.style.width = fillPercents[cfg.stopAt];
        fillBar.style.background = cfg.updated
          ? "linear-gradient(90deg, #165dff, #0d8a56)"
          : "linear-gradient(90deg, #165dff, #c81e3a)";
      });

      later(580, () => {
        pillars.forEach((p, idx) => {
          const [cls, txt] = cfg.gStates[idx];
          p.classList.add(cls);
          p.querySelector(".gate-shutter").textContent = txt;
        });

        if (cfg.deflect) {
          orb1.style.top = "88%";
          chute.classList.add("is-catching");
        }
        if (cfg.updated) {
          ledger.classList.add("is-updated");
        }
        ledger.querySelector(".ledger-num").textContent = cfg.budget;
        const rows = ledger.querySelectorAll(".ledger-row strong");
        rows[0].textContent = cfg.writes;
        rows[1].textContent = cfg.readback;

        chute.replaceChildren(
          el("div", "",
            el("strong", "", cfg.chuteTitle),
            el("p", "muted", cfg.chuteDesc)),
          badge(cfg.updated ? "success" : "warning", cfg.updated ? "幂等去重 + 回读通过" : "已安全拦截兜底"),
        );
      });

      setInsight(cfg.updated ? "success" : "danger", "治理闯关结果", cfg.headline, cfg.pills);
    }

    launchCase();
  }

  /* ==========================================================================
     ACT 5: ⑥ 输出拦截激光扫描传送带（3 套大衣素材卡激光终检 + 局部重做）
     ========================================================================== */
  function mountAct5Rule6() {
    function runConveyor() {
      clearActTimers();
      const mode = state.ruleCase;

      byId("act-triggers").replaceChildren(
        (() => {
          const b = btn("🔧 第 2 套漏标签（局部重做 1 / 2 / 1）", "trig-btn" + (mode === "repair" ? " active" : ""));
          b.addEventListener("click", () => { state.ruleCase = "repair"; runConveyor(); });
          return b;
        })(),
        (() => {
          const b = btn("♾️ 连续 2 轮违禁词（超限熔断转草稿 · 0 写库）", "trig-btn" + (mode === "persistent" ? " active tone-danger" : ""));
          b.addEventListener("click", () => { state.ruleCase = "persistent"; runConveyor(); });
          return b;
        })(),
        (() => {
          const b = btn("✨ 3 套一次全合规（直通落库 1 / 1 / 1）", "trig-btn" + (mode === "clean" ? " active tone-green" : ""));
          b.addEventListener("click", () => { state.ruleCase = "clean"; runConveyor(); });
          return b;
        })(),
      );

      const laser = el("div", "laser-bar");
      const statusBadge = badge("info", "激光扫描终检中…");

      function makeCard(num, subtitle, copyText, labelText, callsText, hashText) {
        return el("article", "coat-card",
          el("div", "coat-card-top",
            el("span", "coat-title", "🧥 素材 #" + num + " · " + subtitle),
            el("span", "coat-calls", callsText)),
          el("div", "coat-field",
            el("small", "", "面料成分（核对 Neo4j 商品本体）"),
            el("strong", "", "30% 羊毛 / 70% 聚酯纤维 ✓")),
          el("div", "coat-field coat-copy",
            el("small", "", "卖点文案（核对违禁词与否定约束）"),
            el("strong", "", copyText)),
          el("div", "coat-field coat-label",
            el("small", "", "跨境必填合规标签"),
            el("strong", "", labelText)),
          el("div", "coat-hash",
            el("span", "", "对象指纹"),
            el("code", "", hashText)),
        );
      }

      const card1 = makeCard(1, "秋冬大衣主图", "简短呈现廓形版型与垂坠感", "✓ [成分已标注]", "生成 1 次", "d52f1c…da50");
      const card2 = makeCard(
        2,
        "面料卖点卡",
        mode === "persistent" ? "❌ “穿上永久保暖抗寒！”" : "简短呈现双面呢混纺质感",
        mode === "repair" ? "❌ [缺失必填合规标签!]" : "✓ [成分已标注]",
        "生成 1 次",
        "e237d7…323d",
      );
      const card3 = makeCard(3, "通勤穿搭卡", "简短呈现日常通勤叠穿层次", "✓ [成分已标注]", "生成 1 次", "13dc59…174d");

      const dockBox = el("div", "dock-result", "等待 ⑥ 激光扫描终检完成后决定是否放行 save_canvas…");
      const dock = el("aside", "rule6-dock",
        el("div", "",
          badge("info", "独立于 Agent 的外部子系统"),
          el("h3", {style: "margin-top:8px"}, "🛡️ ⑥ 输出拦截规则引擎"),
          el("p", {style: "font-size:11.5px;color:#94a3b8;margin-top:4px"}, "由灰度测试环境的上线评测规则演化而来")),
        el("div", "rule-checklist",
          el("div", "rule-chk chk-1", el("span", "", "1. 输出 Schema 与必填项"), el("strong", "mono", "核验中…")),
          el("div", "rule-chk", el("span", "", "2. 请求套数完成度 (3套)"), el("strong", "mono", "3 / 3 ✓")),
          el("div", "rule-chk", el("span", "", "3. 商品本体事实一致性"), el("strong", "mono", "30/70 ✓")),
          el("div", "rule-chk chk-4", el("span", "", "4. 合规标签 & 禁词红线"), el("strong", "mono", "扫描中…"))),
        dockBox,
      );

      const bed = el("div", "scanner-bed",
        el("div", "scanner-head",
          el("strong", "", "内容域主 Loop 产出传送带（所有预算与 3 套数量均为合成演示假设）"),
          statusBadge),
        el("div", "cards-belt", laser, card1, card2, card3),
      );

      byId("stage-mount").replaceChildren(el("div", "conveyor-arena", bed, dock));
      setInsight("info", "⑥ 激光扫描中", "独立于 Agent 的 ⑥ 输出拦截规则引擎正在逐套核验 Schema、本体成分一致性与合规标签红线…", ["灰度评测规则演化", "独立于 Agent 运行"]);

      // Step 1: trigger laser scan across belt
      later(60, () => laser.classList.add("scanning"));

      // Step 2: first scan verdict at 980ms
      later(980, () => {
        dock.querySelector(".chk-1 strong").textContent = "结构完整 ✓";
        card1.classList.add("card-pass");
        card1.querySelector(".coat-calls").textContent = "🔒 1 次锁定";
        card3.classList.add("card-pass");
        card3.querySelector(".coat-calls").textContent = "🔒 1 次锁定";

        const chk4 = dock.querySelector(".chk-4 strong");

        if (mode === "clean") {
          card2.classList.add("card-pass");
          card2.querySelector(".coat-calls").textContent = "🔒 1 次锁定";
          chk4.textContent = "全部通过 ✓";
          statusBadge.className = "badge success";
          statusBadge.replaceChildren(el("i"), "⑥ 一次全过放行");
          dockBox.textContent = "✅ save_canvas 已过权限网关写库（1 次）并回读一致！各套生成次数：1 / 1 / 1。";
          setInsight("success", "一次直通", "3 套大衣素材一次通过 ⑥ 五维规则核验，直接经权限网关写入画布并回读一致。", ["生成调用 1 / 1 / 1", "画布写后回读一致"]);
          return;
        }

        // Card 2 fails first scan!
        card2.classList.add("card-fail");
        chk4.textContent = "#2 拦截打回!";
        statusBadge.className = "badge danger";
        statusBadge.replaceChildren(el("i"), "⑥ 拦截 #2 违规 · 打回局部重做");
        dockBox.className = "dock-result warn";
        dockBox.textContent = "⏸ 已拦停画布写库！#1、#3 指纹锁定保留，仅将 #2 结构化错误码打回内容域 Loop…";
      });

      if (mode === "repair") {
        // Step 3: Partial regeneration of ONLY Card #2
        later(2050, () => {
          card2.classList.remove("card-fail");
          card2.classList.add("card-rework");
          card2.querySelector(".coat-calls").textContent = "↺ 局部重跑第 2 次…";
          card2.querySelector(".coat-label strong").textContent = "🔧 正在补齐 [成分已标注]…";
          statusBadge.className = "badge info";
          statusBadge.replaceChildren(el("i"), "仅局部重生成素材 #2");
        });

        // Step 4: Re-verify and pass!
        later(3150, () => {
          card2.classList.remove("card-rework");
          card2.classList.add("card-pass");
          card2.querySelector(".coat-calls").textContent = "✓ 2 次修订通过";
          card2.querySelector(".coat-label strong").textContent = "✓ [成分已标注]（已补齐）";
          card2.querySelector(".coat-hash code").textContent = "c53061…a2e3";
          dock.querySelector(".chk-4 strong").textContent = "二检通过 ✓";
          statusBadge.className = "badge success";
          statusBadge.replaceChildren(el("i"), "二检全过 · 写入画布并回读 ✓");
          dockBox.className = "dock-result";
          dockBox.textContent = "✅ 局部修订通过！#1 #3 原指纹未变（调用 1/2/1），save_canvas 写库 1 次并回读一致。";
          setInsight("success", "精准局部重做", "⑥ 抓出第 2 套漏标签后，#1 与 #3 保持原对象指纹不动，仅重跑第 2 套（调用 1 / 2 / 1），二检通过后落库回读。", ["各套生成次数 1 / 2 / 1", "#1 #3 零浪费不陪跑"]);
        });
      } else if (mode === "persistent") {
        // Step 3: Hits regeneration cap 2/2 and downgrades to draft!
        later(2150, () => {
          card2.classList.remove("card-fail");
          card2.classList.add("card-draft");
          card2.querySelector(".coat-calls").textContent = "⚠ 2/2 熔断";
          card2.querySelector(".coat-copy strong").textContent = "⚠ 仍含违禁词「永久保暖」（待人工改）";
          dock.querySelector(".chk-4 strong").textContent = "2/2 熔断降级";
          statusBadge.className = "badge warning";
          statusBadge.replaceChildren(el("i"), "达上限 2/2 · 拦停写库转人工草稿");
          dockBox.className = "dock-result warn";
          dockBox.textContent = "🛟 严禁死循环烧算力！save_canvas 真实写库 0 次，已交边界 Agent 打包为带问题定位的人工草稿。";
          setInsight("warning", "上限熔断降级", "连续重生成达上限（2 / 2 轮）仍未消除违禁词时，⑥ 硬性熔断循环、拦停画布写入（0 写库），安全降级为带批注人工草稿。", ["重生成硬上限 2 / 2", "线上画布真实写库 0 次"]);
        });
      }
    }

    runConveyor();
  }

  /* ==========================================================================
     底部折叠工程对账抽屉（完整保留 5 条真实 Python Trace + 16 原子工具 + 12 项单测指标）
     ========================================================================== */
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

  function currentReplayEvents() {
    const all = state.report?.traces?.[state.trace] || [];
    return state.phase ? all.filter((e) => e.stage === state.phase) : all;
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
          el("span", "event-meta", badge("neutral", ev.stage), el("code", "", ev.kind)),
          el("span", "event-copy", summaryForEvent(ev))),
      );
      b.addEventListener("click", () => {
        state.replayIdx = idx;
        renderReplayList();
      });
      return el("li", "", b);
    }));

    const cur = events[state.replayIdx];
    byId("step-count").textContent = events.length ? (state.replayIdx + 1) + " / " + events.length : "0 / 0";
    byId("prev").disabled = !events.length || state.replayIdx <= 0;
    byId("next").disabled = !events.length || state.replayIdx + 1 >= events.length;

    const detailBox = byId("event-detail");
    if (!cur) {
      detailBox.replaceChildren(el("p", "muted", state.report ? "当前阶段无事件。" : "等待加载 report.json…"));
      return;
    }
    const rows = Object.entries(cur.detail || {}).slice(0, 12).map(([k, v]) =>
      el("div", "", el("dt", "", k), el("dd", "mono", typeof v === "string" ? (ENUM_CN[v] || v) : JSON.stringify(v))));
    detailBox.replaceChildren(
      el("h4", "", "#" + cur.sequence + " · " + cur.kind),
      el("p", "", cur.stage + "阶段 — " + summaryForEvent(cur)),
      el("dl", "value-map", ...rows),
      el("details", "raw", el("summary", "", "查看原始事件 JSON"), el("pre", "", JSON.stringify(cur, null, 2))),
    );
  }

  function renderReportDrawer() {
    const report = state.report;
    if (!report) return;

    byId("trace-tabs").replaceChildren(...Object.entries(TRACE_NAMES).map(([id, name]) => {
      const c = btn(name, "chip");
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

    const all = report.traces?.[state.trace] || [];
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
    const hits = specs.map((s) => ({s, ev: all.find(s.fn)})).filter((x) => x.ev);
    const mWrap = byId("trace-milestones");
    mWrap.hidden = !hits.length;
    mWrap.replaceChildren(
      el("span", "milestone-label", "✨ 关键事件直达："),
      ...hits.map(({s, ev}) => {
        const b = btn(s.label + " #" + ev.sequence, "milestone-btn");
        b.addEventListener("click", () => {
          state.phase = "";
          byId("phase").value = "";
          state.replayIdx = all.findIndex((item) => item.sequence === ev.sequence);
          renderReplayList();
        });
        return b;
      }),
    );

    byId("phase").disabled = false;
    renderReplayList();

    byId("metrics").replaceChildren(...(report.readme_metrics || []).map((row) => {
      const clean = row.metric.replace(/（.*?）/g, "");
      const hasNote = row.metric.includes("合成演示假设");
      return el("article", "metric",
        el("span", "metric-name", clean),
        hasNote ? el("span", "metric-note", "合成演示假设") : null,
        el("strong", "metric-value", row.value));
    }));
  }

  function syncDrawerGraphHighlight(locked = [], added = [], handover = []) {
    if (!state.fixtures?.servers) return;
    const hl = new Map();
    for (const n of locked) hl.set(n, ["success", "锁入前缀"]);
    for (const n of added) hl.set(n, ["info", "沿边补挂"]);
    for (const n of handover) hl.set(n, ["warning", "交主控转派"]);

    const groups = Object.entries(state.fixtures.servers);
    byId("graph-description").textContent = "4 个共享 MCP Server · 16 个原子工具 Manifest";
    const fmt = (arr) => arr.map((x) => ENUM_CN[x] || x).join("、");
    byId("graph").replaceChildren(...groups.map(([srv, list]) =>
      el("section", "server",
        el("div", "server-header", el("h4", "", SERVER_CN[srv] || srv), el("code", "", srv)),
        ...list.map((t) => {
          const [tone, txt] = hl.get(t.name) || ["neutral", "未挂载"];
          return el("article", "tool-card " + tone,
            el("div", "tool-card-top", el("strong", "mono", t.name), badge(tone, txt)),
            el("dl", "value-map",
              el("div", "", el("dt", "", "作用实体"), el("dd", "", fmt(t.target_entities))),
              el("div", "", el("dt", "", "前置状态"), el("dd", "", fmt(t.precondition_states))),
              el("div", "", el("dt", "", "风险等级"), el("dd", "", RISK_CN[t.risk_level] || t.risk_level))));
        }))));
  }

  // Data loading & unit-test contract
  const validate = {
    report: (d) => isRecord(d) && Array.isArray(d.readme_metrics) && isRecord(d.traces),
    fixtures: (d) => isRecord(d) && isRecord(d.servers) && d.assumption === ASSUMPTION,
  };

  function updateSourceStatus() {
    const status = byId("source-status");
    const ok = Boolean(state.report && state.fixtures);
    const err = Object.values(state.loadErrors).filter(Boolean).join(" ");
    status.className = "status-dot " + (ok ? "ok" : "warn");
    status.replaceChildren(el("i"), ok ? "本地数据已同步" : "内置动画已就绪");
    byId("data-message").hidden = !err;
    byId("load-hint").textContent = err;
  }

  async function acceptFile(kind, file) {
    if (!file) return;
    try {
      const parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      if (!validate[kind](parsed)) throw new Error("invalid");
      state[kind] = parsed;
      state.loadErrors[kind] = "";
      if (kind === "report") renderReportDrawer();
      else syncDrawerGraphHighlight(["read_sku", "list_material_history", "save_canvas", "read_canvas"]);
    } catch {
      state.loadErrors[kind] = "所选 JSON 与本 Demo 结构不匹配。";
    }
    updateSourceStatus();
  }

  async function fetchJson(kind) {
    try {
      const res = kind === "report"
        ? await fetch("../results/report.json", {cache: "no-store"})
        : await fetch("../data/synthetic_fixtures.json", {cache: "no-store"});
      if (!res.ok) return;
      const data = await res.json();
      if (validate[kind](data)) {
        state[kind] = data;
        if (kind === "report") renderReportDrawer();
        else syncDrawerGraphHighlight(["read_sku", "list_material_history", "save_canvas", "read_canvas"]);
      }
    } catch {
      // Built-in interactive animations work out of the box even offline
    }
  }

  function bindGlobal() {
    for (const kind of ["report", "fixtures"]) {
      const input = byId(kind + "-file");
      byId("upload-" + kind).addEventListener("click", () => input.click());
      input.addEventListener("change", () => {
        const f = input.files[0];
        input.value = "";
        acceptFile(kind, f);
      });
    }
    byId("phase").addEventListener("change", (ev) => {
      state.phase = ev.target.value;
      state.replayIdx = 0;
      renderReplayList();
    });
    byId("prev").addEventListener("click", () => {
      if (state.replayIdx > 0) { state.replayIdx -= 1; renderReplayList(); }
    });
    byId("next").addEventListener("click", () => {
      if (state.replayIdx + 1 < currentReplayEvents().length) { state.replayIdx += 1; renderReplayList(); }
    });
  }

  bindGlobal();
  switchAct("panorama");
  Promise.allSettled([fetchJson("report"), fetchJson("fixtures")]).then(updateSourceStatus);
})();

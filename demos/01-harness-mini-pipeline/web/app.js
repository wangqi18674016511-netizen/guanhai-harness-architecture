"use strict";

(() => {
  const byId = (id) => document.getElementById(id);
  const assumptions = "所有预算金额与素材套数均为合成演示假设";
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

  function canonical(value) {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    if (isRecord(value)) {
      return "{" + Object.keys(value).sort().map((key) =>
        JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
    }
    return JSON.stringify(value);
  }

  // Fallback SHA-256 when SubtleCrypto is unavailable on file protocol opens.
  function sha256Fallback(input) {
    const seeds = [];
    for (let n = 2; seeds.length < 64; n += 1) {
      if (seeds.every((prime) => n % prime !== 0)) seeds.push(n);
    }
    const fraction = (value) => ((value % 1) * 2 ** 32) >>> 0;
    const hash = seeds.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));
    const constants = seeds.map((prime) => fraction(Math.cbrt(prime)));
    const rotate = (word, bits) => (word >>> bits) | (word << (32 - bits));
    const data = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
    data.set(input);
    data[input.length] = 0x80;
    const block = new DataView(data.buffer);
    block.setUint32(data.length - 8, Math.floor(input.length / 2 ** 29));
    block.setUint32(data.length - 4, input.length * 8);
    const words = new Uint32Array(64);
    for (let offset = 0; offset < data.length; offset += 64) {
      for (let i = 0; i < 16; i += 1) words[i] = block.getUint32(offset + i * 4);
      for (let i = 16; i < 64; i += 1) {
        const x = words[i - 15], y = words[i - 2];
        const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
        const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
        words[i] = words[i - 16] + s0 + words[i - 7] + s1;
      }
      let [a, b, c, d, e, f, g, h] = hash;
      for (let i = 0; i < 64; i += 1) {
        const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        const t1 = h + s1 + ((e & f) ^ (~e & g)) + constants[i] + words[i];
        const t2 = s0 + ((a & b) ^ (a & c) ^ (b & c));
        [a, b, c, d, e, f, g, h] = [(t1 + t2) | 0, a, b, c, (d + t1) | 0, e, f, g];
      }
      [a, b, c, d, e, f, g, h].forEach((value, i) => { hash[i] = (hash[i] + value) >>> 0; });
    }
    return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
  }

  const utf8 = new TextEncoder();
  async function fingerprint(value) {
    const bytes = utf8.encode(canonical(value));
    if (!globalThis.crypto?.subtle) return sha256Fallback(bytes);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  const actionInfo = {
    content: {profile: "content", entity: "sku", state: "content_pending", tool: "save_canvas"},
    stock: {profile: "content", entity: "sku", state: "inventory_pending", tool: "check_inventory"},
    budget: {profile: "advertising", entity: "ad_group", state: "budget_pending", tool: "adjust_ad_budget"},
  };

  function merge(values, updates) {
    for (const [name, value] of Object.entries(updates)) {
      if (isRecord(value) && isRecord(values[name])) merge(values[name], value);
      else values[name] = clone(value);
    }
  }

  function snapshot(config, request) {
    const locked = new Set(["global_redlines", "compliance_rules", ...config.locked_fields]);
    const values = clone(config.enterprise);
    [config.public, config.personal, request].forEach((layer) => {
      merge(values, Object.fromEntries(Object.entries(layer).filter(([key]) =>
        config.overridable_fields.includes(key) && !locked.has(key))));
    });
    return {version: config.version, values};
  }

  const matchesRoute = (tool, entity, state, profile) => tool.target_entities.includes(entity)
    && tool.precondition_states.includes(state) && tool.allowed_profiles.includes(profile);

  function route(tools, entity, state, profile, grants) {
    return tools.filter((tool) => matchesRoute(tool, entity, state, profile)
      && (tool.risk_level === "read_draft" || grants.has(tool.permission))).slice(0, 4);
  }

  function expand(tools, mounted, producer, previous, current, entity, profile, domain) {
    if (previous === current || !mounted.includes(producer)
      || !producer.output_states.includes(current) || !producer.target_entities.includes(entity)) {
      return {mounted, added: [], handovers: []};
    }
    const eligible = [], handovers = new Map(), seen = new Set();
    const frontier = [[current, 1]];
    for (const [state, hop] of frontier) {
      if (seen.has(state)) continue;
      seen.add(state);
      for (const tool of tools) {
        if (!tool.precondition_states.includes(state) || !tool.target_entities.includes(entity)) continue;
        const foreignWrite = tool.domain !== domain && tool.risk_level !== "read_draft";
        const matches = matchesRoute(tool, entity, current, profile) && !foreignWrite;
        if (matches && !mounted.includes(tool) && !eligible.includes(tool)) eligible.push(tool);
        else if (tool.precondition_states.includes(current) && foreignWrite) handovers.set(tool.name, tool);
        if (hop === 1 && matches) frontier.push(...tool.output_states.map((output) => [output, hop + 1]));
      }
    }
    const retained = mounted.filter((tool) => matchesRoute(tool, entity, current, profile)
      && (tool.domain === domain || tool.risk_level === "read_draft"));
    const added = eligible.slice(0, Math.max(1, 4 - retained.length));
    return {
      mounted: added.length ? retained.slice(0, 4 - added.length).concat(added) : mounted,
      added,
      handovers: [...handovers.values()],
    };
  }

  const stageNames = [
    "Profile 前置检查", "风险分级", "Approval Gate 审批", "恢复前强校",
    "目标动作网关交集", "幂等执行", "回读核对",
  ];
  const railShortNames = [
    "Profile 早拦", "风险分级", "主管审批", "恢复强校", "网关交集", "幂等写入", "平台回读",
  ];
  const statusText = {
    success: "通过", info: "已执行", warning: "待处理", danger: "已拦截", neutral: "未进入",
  };
  const riskNames = {
    read_draft: "只读与草稿", reversible_write: "可回滚写操作", high_risk: "高风险写操作",
  };
  const riskTones = {
    read_draft: "neutral", reversible_write: "info", high_risk: "warning",
  };
  const enumLabels = {
    sku: "商品 SKU", ad_group: "广告组", buyer: "买家", material: "素材资产", material_asset: "素材资产", canvas: "画布",
    content_pending: "待生成素材", inventory_pending: "待核查库存", inventory_available: "库存正常在售",
    inventory_frozen: "库存已冻结", stock_allocated: "已完成调拨", budget_pending: "待调整预算",
    budget_adjusted: "预算已调整", sku_loaded: "商品主数据已读", material_history_loaded: "历史素材已读",
    alternative_batches_listed: "替代批次已查", alternative_batches_found: "替代批次已查",
    presale_guidelines_loaded: "预售规范已加载",
    material_spec_loaded: "素材规格已读", material_format_checked: "素材格式已检", format_checked: "格式已校验",
    canvas_saved: "画布已保存", canvas_loaded: "画布已读取", buyer_profile_loaded: "买家画像已读",
    buyer_linked: "买家已关联", template_pending: "待加载画布模板", platform_policy_pending: "待核查平台规则",
    canvas_template_loaded: "画布模板已读", ad_group_loaded: "广告组已读",
    ad_delivery_loaded: "投放数据已读", platform_policy_loaded: "平台规则已读",
    content: "内容域", advertising: "投放域", supply_chain: "供应链域",
    on_sale: "在售", active: "投放中", approved: "已批准", denied: "已拒绝", rejected: "已驳回",
    reassess: "阻断重评", validated: "强校通过", allow: "放行", deny: "拦截",
    downgrade: "降级草稿 (downgrade)", dispatch: "跨岗转派 (dispatch)", escalate: "升级审批 (escalate)",
    clarify: "反问澄清 (clarify)", terminate: "终止调用 (terminate)",
    handover_to_master: "交主控转派 (handover_to_master)",
    batch_unavailable: "批次不可用（已冻结）", sku_not_on_sale: "商品非在售",
    ad_group_inactive: "广告组未启用",
  };
  const actorNames = {
    "STAFF-CAMPAIGN": "投放员工（全读写）",
    "STAFF-CONTENT": "内容员工（无调预算权）",
    "STAFF-ASSISTANT": "只读助理（无写权与素材库权）",
    "STAFF-OTHER-SITE": "异站员工（OBO 站点隔离）",
  };

  function employeeGrants(fixtures, staff, field = "permissions") {
    return new Set((fixtures.employees[staff]?.roles || [])
      .flatMap((role) => fixtures.obo_roles[role]?.[field] || []));
  }

  function profileReason(tool, profileId, profile, grants) {
    if (!tool.allowed_profiles.includes(profileId)) {
      return profileId !== tool.domain ? "other_domain" : "profile_role_forbidden";
    }
    if (tool.risk_level !== "read_draft" && (!profile.scope.includes(tool.permission)
        || !grants.has(tool.permission))) return "profile_missing_write";
    return null;
  }

  function permissionGateway(tool, fixtures, identity, site) {
    const {profileId, profile, staff, key, grants} = identity;
    const employee = fixtures.employees[staff];
    const effective = profile.scope.filter((permission) => grants.has(permission)).sort();
    const checks = {
      scoped_key: key === fixtures.agent_profiles[profileId].scoped_key,
      whitelisted: profile.whitelist.includes(tool.name),
      obo_present: Boolean(employee),
      scope_intersection: effective.includes(tool.permission),
    };
    const reason = Object.entries(checks).find(([, passed]) => !passed);
    return {
      tool: tool.name, staff_id: staff, site, checks, effective_permissions: effective,
      reason: reason ? "gateway_" + reason[0] : (!employee.sites.includes(site) ? "gateway_obo_site" : null),
    };
  }

  async function historyReference(demo, tool) {
    const template = demo.history_template;
    const rows = Array.from({length: template.row_count}, (_, index) => {
      const number = String(index + 1).padStart(3, "0");
      return {
        material_id: "HIST-DEMO-" + number, title: template.title + " " + number,
        format: template.formats[index % template.formats.length], sku_id: demo.sku_id,
      };
    });
    if (utf8.encode(canonical(rows)).length <= 1024) return rows;
    return {summary: {row_count: rows.length}, schema: tool.output_schema, sample: rows.slice(0, 2),
      handle: "material:" + await fingerprint(rows)};
  }

  function inspectMaterials(materials, count, sku, compliance, rules, negatives) {
    const issues = [];
    const issue = (index, code, field) => issues.push({code, item_index: index, field});
    const types = {
      string: (value) => typeof value === "string",
      object: isRecord,
      string_array: (value) => Array.isArray(value) && value.every((item) => typeof item === "string"),
    };
    for (let index = materials.length + 1; index <= count; index += 1) issue(index, "MATERIAL_MISSING", "materials");
    for (const [position, item] of materials.entries()) {
      const index = position + 1;
      if (index > count) { issue(index, "MATERIAL_EXCESS", "materials"); continue; }
      if (!isRecord(item)) { issue(index, "OUTPUT_SCHEMA_INVALID", "material"); continue; }
      for (const [field, value] of Object.entries(item)) {
        const valid = types[rules.field_types[field]];
        if (!valid || !valid(value)) issue(index, "OUTPUT_SCHEMA_INVALID", field);
      }
      for (const field of rules.required_fields) {
        const value = item[field];
        if (value == null || value === "" || (isRecord(value) && !Object.keys(value).length)) {
          issue(index, "REQUIRED_FIELD_MISSING", field);
        }
      }
      for (const field of ["sku_id", "composition"]) {
        if (field in item && canonical(item[field]) !== canonical(sku[field])) {
          issue(index, "ONTOLOGY_FACT_MISMATCH", field);
        }
      }
      for (const field of ["title", "copy"]) {
        const value = item[field];
        if (typeof value === "string" && [...compliance.forbidden_terms, ...negatives]
          .some((term) => value.toLowerCase().includes(term.toLowerCase()))) issue(index, "FORBIDDEN_TERM", field);
      }
      if (!Array.isArray(item.compliance_labels) || !item.compliance_labels.includes(compliance.required_label)) {
        issue(index, "COMPLIANCE_LABEL_MISSING", "compliance_labels");
      }
    }
    return issues;
  }

  async function runRules(config, rules, sku, mode, negatives) {
    const {material_count: count, compliance_rules: compliance, tone} = config;
    function generate(index, repairing = false) {
      const item = {
        title: "秋冬合成大衣 · 素材 " + index + (repairing ? " · 修订" : ""),
        copy: tone + "呈现外套版型与面料", sku_id: sku.sku_id, composition: clone(sku.composition),
      };
      if (index !== 2 || mode === "clean" || (repairing && mode !== "persistent")) {
        item.compliance_labels = [compliance.required_label];
      }
      return item;
    }
    const initial = Array.from({length: count}, (_, index) => generate(index + 1));
    const materials = initial.slice();
    const regenerated = [], interception = [];
    let rounds = 0;
    let issues = inspectMaterials(materials, count, sku, compliance, rules, negatives);
    while (issues.length) {
      interception.push(issues);
      if (rounds >= rules.max_regenerations) break;
      const indices = [...new Set(issues.map((issue) => issue.item_index))].sort((a, b) => a - b);
      if (materials.length > count) materials.length = count;
      indices.filter((index) => index <= count).forEach((index) => {
        materials[index - 1] = generate(index, true);
        regenerated.push(index);
      });
      rounds += 1;
      issues = inspectMaterials(materials, count, sku, compliance, rules, negatives);
    }
    const items = await Promise.all(materials.map(async (material, index) => ({
      item: index + 1,
      material,
      retained: material === initial[index],
      regenerationCount: regenerated.filter((item) => item === index + 1).length,
      initialHash: await fingerprint(initial[index]),
      currentHash: await fingerprint(material),
      issues: interception.flat().filter((issue) => issue.item_index === index + 1)
        .filter((issue, position, all) => all.findIndex((other) => other.code === issue.code) === position),
      remaining: issues.filter((issue) => issue.item_index === index + 1),
    })));
    return {status: issues.length ? "downgraded_draft" : "cleared", items, rounds, materials,
      version: rules.version, source: rules.derived_from, limit: rules.max_regenerations};
  }

  function buildVerdict(result, input, demo) {
    const actor = actorNames[input.staff] || input.staff;
    const promptMap = {
      content: "“帮我给秋冬合成大衣出 " + demo.requested_material_count + " 套投放素材”"
        + (input.negative ? " ➔ 追问：“" + demo.negative_constraint + "”" : ""),
      stock: "“查一下这批秋冬合成大衣现在的库存能不能直接投？”",
      budget: "“把测试广告组日预算从 500 调到 " + demo.desired_daily_budget + "（合成演示假设）”",
    };
    const promptText = promptMap[input.action];

    if (result.boundary?.reason === "gateway_obo_site") {
      return {
        tone: "danger", badgeLabel: "权限网关硬拦截", actor, promptText,
        headline: "跨站点请求已被权限网关确定性拦截（OBO 站点隔离）",
        explain: "发起人虽然具备业务角色，但所属站点为 demo_other_shop，与目标商品/广告组站点 demo_shop 交集为空，外部调用未放行。",
      };
    }
    if (input.action === "content") {
      if (result.boundary?.reason === "gateway_scope_intersection") {
        return {
          tone: "danger", badgeLabel: "网关交集拦截", actor, promptText,
          headline: "前置读取素材智库被权限网关拦截（缺少 material:read）",
          explain: "只读助理不具备多模态素材智库读取权限，Agent 作用域 ∩ 员工 OBO 交集校验未通过，生成流程安全终止。",
        };
      }
      if (result.output?.status === "downgraded_draft") {
        return {
          tone: "warning", badgeLabel: "超上限降级人工草稿", actor, promptText,
          headline: "⑥ 输出拦截连续 " + result.output.rounds + " 轮未修复，已自动降级为带问题标注的草稿",
          explain: "第 2 套素材持续缺失合规标签达到重生成上限，系统停止死循环打回，拦截画布正式写入并转交人工处理。",
        };
      }
      if (result.output?.rounds > 0) {
        return {
          tone: "success", badgeLabel: "局部修复并交付画布", actor, promptText,
          headline: "⑥ 精准拦截第 2 套漏标签并局部重做，第 1、3 套原样保留，前缀 0 次重建",
          explain: (input.negative ? "中途追加否定约束仅写入尾部免压锚点，未打穿前缀缓存；" : "")
            + "修复通过后经网关写入画布并完成回读核对。",
        };
      }
      return {
        tone: "success", badgeLabel: "一次通过并交付画布", actor, promptText,
        headline: "3 套素材一次通过 ⑥ 独立规则检验，已写入画布并回读一致",
        explain: "能力图谱锁入 4 个内容域原子工具，32 行历史素材自动转句柄分页，前缀缓存保持 0 次重建。",
      };
    }
    if (input.action === "stock") {
      if (result.stockState === "inventory_frozen") {
        return {
          tone: "warning", badgeLabel: "沿边补挂 + 跨域转派", actor, promptText,
          headline: "查出「库存已冻结」：本域自动补挂 2 个只读工具（重建前缀 1 次），供应链调拨交主控转派",
          explain: "沿「产出物 → 前置状态」走 1~2 跳：内容域权限内的替代批次与预售规范自动补挂，跨域写工具 allocate_stock 严禁直接挂给内容域。",
        };
      }
      return {
        tone: "success", badgeLabel: "库存正常 · 缓存复用", actor, promptText,
        headline: "库存状态正常在售，无需扩展工具，原前缀缓存继续复用（重建 0 次）",
        explain: "读操作同样穿过权限网关完成 scoped Key、白名单与员工 OBO 校验。",
      };
    }
    // budget action
    if (result.boundary?.reason === "profile_missing_write") {
      return {
        tone: "warning", badgeLabel: "Profile 第一关早拦", actor, promptText,
        headline: "无预算写权限：在调工具前直接拦下并转为预算草稿单，0 次打扰主管审批",
        explain: "Profile 前置检查发现该身份缺少 ads:write，当场交由边界 Agent 降级为 budget_draft，不浪费后续审批流。",
      };
    }
    if (input.approval === "self") {
      return {
        tone: "danger", badgeLabel: "拒绝发起人自审", actor, promptText,
        headline: "高危资金操作触发 Approval Gate：本人自审被硬性拒绝，外部预算未改动",
        explain: "高风险写操作必须由具备审批角色且同站点的独立主管批准，防止自审退化为无效确认。",
      };
    }
    if (input.approval === "rejected") {
      return {
        tone: "danger", badgeLabel: "主管已驳回", actor, promptText,
        headline: "投放主管驳回预算调整，边界 Agent 已终止本次调用，预算维持 " + result.oldBudget,
        explain: "审批驳回后不会进入恢复强校与外部网关写调用。",
      };
    }
    if (input.stale) {
      return {
        tone: "danger", badgeLabel: "恢复前强校阻断", actor, promptText,
        headline: "主管虽已批准，但恢复前强校抓出「挂起期间批次冻结升版」，阻断执行（reassess）",
        explain: "跨时差审批唤醒前必须重验商品在售、批次版本与广告组状态；前提已变当场停手，平台预算保持 " + result.oldBudget + " 未误改。",
      };
    }
    return {
      tone: "success", badgeLabel: "主管批准 · 幂等闭环", actor, promptText,
      headline: "主管批准 ➔ 恢复强校通过 ➔ 网关交集放行 ➔ 预算 " + result.oldBudget + " → " + result.finalValue + " 回读一致",
      explain: input.retry
        ? "已模拟网络超时重试：同一幂等键命中已有账本回执，实际仅向外部平台写入 1 次，杜绝重复扣改。"
        : "写操作携带唯一幂等键执行，并在拿到回执后立即经网关回读平台实际值确认生效。",
    };
  }

  async function simulate(fixtures, input) {
    const {demo, ontology, output_rules: rules} = fixtures;
    const action = actionInfo[input.action];
    const profileId = action.profile;
    const profile = fixtures.agent_profiles[profileId];
    const grants = employeeGrants(fixtures, input.staff);
    const identity = {profileId, profile, grants, staff: input.staff, key: profile.scoped_key};
    const tools = Object.values(fixtures.servers).flat();
    const allTools = new Map(tools.map((tool) => [tool.name, tool]));
    const mainTool = allTools.get(action.tool);
    const group = ontology.ad_groups[demo.group_id];
    const sku = ontology.products[demo.sku_id];
    const batch = ontology.batches[demo.batch_id];
    const oldBudget = group.daily_budget;
    const newBudget = demo.desired_daily_budget;
    const objective = {
      content: "制作大衣投放素材", stock: "查验大衣库存并定位可用素材方案", budget: "申请测试广告预算调整",
    }[input.action];
    const request = {objective};
    if (input.action === "content") request.material_count = demo.requested_material_count;
    const task = snapshot(fixtures.config, request);
    let mounted = route(tools, action.entity, action.state, profileId, grants);
    if (mounted.length < 2) throw new Error("符合实体、状态与角色的原子工具不足");
    let added = [], handovers = [];
    const makePrefix = (selection) => [
      ["全局红线", {"红线": task.values.global_redlines, "合规规则": task.values.compliance_rules}],
      ["Agent Profile 契约", profile.contract],
      ["原子工具 Schema", selection.map(({name, input_schema, output_schema}) => ({name, input_schema, output_schema}))],
    ];
    const initialPrefix = makePrefix(mounted);
    const anchors = {"目标": objective, "锁定实体": action.entity === "sku" ? demo.sku_id : demo.group_id,
      "批次": demo.batch_id, "演示假设": fixtures.assumption, "否定约束": []};
    const facts = [], memory = [], notes = [], skill = [], recent = [];
    let currentInput = objective;
    const stages = stageNames.map((title) => ({title, status: "neutral", message: ""}));
    const stage = (index, status, message, details, label) => Object.assign(stages[index], {
      status, message, details, label,
    });
    let boundary = null, output = null, writes = 0, finalValue = null, stockState = null;
    let diffSummary = "";
    const updatedTailSlots = [];
    const gatewayChecks = [];

    function boundaryDecision(path, reason, message) { boundary = {path, reason, message}; }
    function check(name, site, purpose) {
      const tool = allTools.get(name);
      const reason = profileReason(tool, profileId, profile, grants);
      if (reason) return {tool: name, purpose, reason, skipped_gateway: true};
      const result = permissionGateway(tool, fixtures, identity, site);
      const entry = {...result, purpose};
      gatewayChecks.push(entry);
      return entry;
    }

    const receipts = new Map();
    function commit(name, site, key, payload, write, readName, read, expected, retry) {
      const entry = check(name, site, "执行");
      if (entry.reason) {
        stage(4, "danger", "权限网关拒绝调用。", gatewayChecks, "网关拦截");
        boundaryDecision("terminate", entry.reason, "权限未满足，终止本次调用。");
        return null;
      }
      const invoke = () => {
        if (receipts.has(key)) {
          const previous = receipts.get(key);
          if (previous.payload !== canonical(payload)) throw new Error("同一幂等键的参数不一致");
          return {deduplicated: true};
        }
        write();
        writes += 1;
        receipts.set(key, {payload: canonical(payload)});
        return {deduplicated: false};
      };
      invoke();
      let repeated = false;
      if (retry) {
        const retryEntry = check(name, site, "超时重试");
        if (!retryEntry.reason) repeated = invoke().deduplicated;
      }
      stage(5, "info", repeated ? "同一幂等键重试命中已有回执。" : "已携带幂等键写入。", {
        idempotency_key: key, first_receipt: retry ? "模拟超时" : "已收到",
        deduplicated: repeated, write_count: writes,
      }, "写入 " + writes + " 次");
      const readEntry = check(readName, site, "回读");
      stage(4, "success", "校验 scoped Key、固定白名单和员工 OBO。", gatewayChecks, "网关放行");
      const actual = readEntry.reason ? null : read();
      const consistent = canonical(actual) === canonical(expected);
      stage(6, consistent ? "success" : "danger",
        consistent ? "通过 MCP 读工具核对实际值。" : "回读不一致，触发告警。",
        {expected, actual}, consistent ? "回读一致" : "回读告警");
      return actual;
    }

    if (input.action === "content") {
      const modelRead = check("read_sku", sku.site, "商品本体");
      const materialRead = check("list_material_history", sku.site, "历史素材");
      if (!modelRead.reason) facts.push(sku);
      if (!materialRead.reason) facts.push(await historyReference(demo, allTools.get("list_material_history")));
      skill.push("大衣投放素材逐套标注成分");
      if (input.negative && !modelRead.reason && !materialRead.reason) {
        anchors["否定约束"].push(demo.negative_constraint);
        if (task.values.recent_turns > 0) recent.push(currentInput);
        currentInput = demo.negative_constraint;
        updatedTailSlots.push("免压锚点", "最近 K 轮原文", "当次输入");
        diffSummary = "已追加否定约束：前缀哈希保持 0 变化（命中缓存），仅更新尾部 01 免压锚点、07 最近 K 轮原文与 08 当次输入。";
      }
      if (input.staff === "STAFF-CAMPAIGN" || input.staff === "STAFF-CONTENT") {
        memory.push({channel: "A", preference: "展示时优先短句"});
      }
      if (!modelRead.reason && !materialRead.reason) notes.push("已查商品本体及历史素材");
      else {
        const denied = modelRead.reason ? modelRead : materialRead;
        stage(0, "success", "内容域读工具通过 Profile 可见性检查。");
        stage(1, "info", "资料查询属于只读与草稿。", null, riskNames.read_draft);
        stage(2, "neutral", "只读查询不进入高风险审批。", null, "不适用");
        stage(3, "neutral", "本次未挂起。", null, "不适用");
        stage(4, "danger", "资料读取被权限网关硬拦截（Agent 作用域 ∩ 员工 OBO 未满足）。", gatewayChecks, "网关拦截");
        boundaryDecision("terminate", denied.reason, "前置资料读取未通过网关交集校验，停止生成与交付。");
      }
      if (!boundary) {
        output = await runRules(task.values, rules, sku, input.contentMode,
          input.negative ? [demo.negative_term] : []);
        if (output.status === "downgraded_draft") {
          const why = "⑥ 的重生成轮数已达上限，保留带问题索引的草稿转人工。";
          stage(0, "success", "内容域资料读取已通过 Profile。");
          stage(1, "info", "⑥ 拦截未放行，未进入画布写入阶段。", null, "拦截转草稿");
          stage(2, "neutral", "未进入审批。", null, "未进入");
          stage(3, "neutral", "本次未挂起。", null, "未进入");
          stage(4, "neutral", "产出已被 ⑥ 降级为草稿，未向外部发起 save_canvas 写调用（前置只读网关记录见展开）。",
            gatewayChecks, "写调用未发起");
          notes.push(why);
        } else {
          const reason = profileReason(mainTool, profileId, profile, grants);
          if (reason) {
            stage(0, "danger", "发起人缺少 Canvas 写权限，写请求在 Profile 前置拦截。", {reason}, "前置拦截");
            stage(1, "neutral", "已在 Profile 阶段拦停。", null, "未进入");
            stage(2, "neutral", "未进入审批。", null, "未进入");
            stage(3, "neutral", "本次未挂起。", null, "未进入");
            stage(4, "neutral", "写操作已在 Profile 前置拦下，未向网关发起 save_canvas 写调用。",
              gatewayChecks, "写调用未发起");
            boundaryDecision("downgrade", reason, "降级为只读结果或私有草稿。");
          } else {
            stage(0, "success", "内容域资料读取与 Canvas 写入通过 Profile。");
            stage(1, "info", "⑥ 检查通过，Canvas 保存属于可回滚写操作。", null, riskNames.reversible_write);
            stage(2, "neutral", "可回滚写操作无需高风险审批。", null, "不适用");
            stage(3, "neutral", "本次未挂起。", null, "不适用");
            const canvas = {sku_id: sku.sku_id, materials: output.materials};
            let saved = null;
            const actual = commit("save_canvas", sku.site, "sandbox-canvas", canvas,
              () => { saved = clone(canvas); }, "read_canvas", () => saved, canvas, false);
            if (actual) notes.push("Canvas 保存并回读一致");
          }
        }
      }
    }

    if (input.action === "stock") {
      const gate = check(mainTool.name, sku.site, "查询库存");
      stage(0, "success", "通过清单内的库存读取权限检查。");
      stage(1, "info", "库存查询属于只读与草稿。", null, riskNames.read_draft);
      stage(2, "neutral", "库存查询无需高风险审批。", null, "不适用");
      stage(3, "neutral", "本次未挂起。", null, "不适用");
      stage(4, gate.reason ? "danger" : "success",
        gate.reason ? "库存读取被权限网关硬拦截。" : "库存查询已通过权限网关。", gatewayChecks,
        gate.reason ? "网关拦截" : "读调用放行");
      if (gate.reason) boundaryDecision("terminate", gate.reason, "库存读取被网关拦截。");
      else {
        stockState = input.stockMode === "frozen" ? "inventory_frozen" : batch.state;
        facts.push({...batch, state: stockState});
        const next = expand(tools, mounted, mainTool, action.state, stockState, action.entity, profileId, profile.domain);
        ({mounted, added, handovers} = next);
        if (stockState === "inventory_frozen") {
          notes.push("库存已冻结，沿状态边补挂本域工具，跨域调拨交主控转派。");
          updatedTailSlots.push("Agent 任务笔记", "事实卡");
          diffSummary = "状态变为「库存已冻结」：沿边补挂 " + added.length + " 个内容域工具并触发 1 次前缀重建；供应链调拨不挂给本域，已发出转派信号。";
        } else {
          notes.push("库存正常，复用原前缀（重建 0 次）。");
        }
        for (const tool of added) {
          const followUp = check(tool.name, sku.site, "沿边补挂后读取");
          if (followUp.reason) {
            boundaryDecision("terminate", followUp.reason, "后续工具已补挂，发起人的 OBO 权限不足以调用。");
            stage(4, "danger", "库存查询通过，后续读取被网关拦截。", gatewayChecks, "部分拦截");
            break;
          }
          if (tool.name === "list_alternative_batches") {
            facts.push({"可替代在售批次": Object.values(ontology.batches)
              .filter((item) => item.sku_id === sku.sku_id && item.batch_id !== batch.batch_id
                && item.state === "inventory_available").map((item) => item.batch_id)});
          } else {
            facts.push({"预售素材规范": "预售素材须注明发货条件"});
          }
        }
        stage(5, "neutral", "本链路仅执行读取。", null, "不适用");
        stage(6, "neutral", "未产生写入回执。", null, "不适用");
      }
    }

    if (input.action === "budget") {
      const reason = profileReason(mainTool, profileId, profile, grants);
      finalValue = oldBudget;
      if (reason) {
        stage(0, "danger", "发起人缺少预算写权限，在调工具前直接拦下，审批链未启动。", {reason}, "前置拦截");
        boundaryDecision("downgrade", reason, "不打扰主管审批，直接降级生成 budget_draft 预算草稿单。");
      } else {
        stage(0, "success", "发起人角色具备预算写权限。");
        stage(1, "info", "资金变更属高风险操作，须经独立主管审批。", null, riskNames.high_risk);
        const snapshotReads = ["read_ad_group", "check_inventory", "read_sku"];
        const before = {group_status: group.status, group_budget: group.daily_budget,
          group_site: group.site, group_sku_id: group.sku_id, batch_id: batch.batch_id,
          batch_sku_id: batch.sku_id, batch_version: batch.version, batch_state: batch.state,
          sku_status: sku.status, sku_site: sku.site};
        const canRead = (purpose) => snapshotReads.every((name) =>
          !check(name, name === "read_ad_group" ? group.site : sku.site, purpose).reason);
        if (!canRead("审批挂起快照")) {
          stage(2, "neutral", "前置快照读取被网关拦截，未创建挂起审批单。", null, "未挂起");
          stage(3, "neutral", "本次未挂起。", null, "未进入");
          stage(4, "danger", "员工 OBO 站点或读权限未通过网关交集校验。", gatewayChecks, "网关拦截");
          boundaryDecision("terminate", gatewayChecks.find((entry) => entry.reason)?.reason, "跨站点或无读权限，网关硬拦截。");
        } else {
          const snapshotChecks = clone(gatewayChecks);
          facts.push({group_id: group.group_id, ...before});
          const approver = input.approval === "self" ? input.staff : "STAFF-SUPERVISOR";
          const approvals = employeeGrants(fixtures, approver, "approval_roles");
          const approved = approver !== input.staff && approvals.has(profile.approval_role)
            && fixtures.employees[approver]?.sites.includes(sku.site) && input.approval !== "rejected";
          const approvalReason = approver === input.staff ? "self_approval_forbidden"
            : input.approval === "rejected" ? "approval_rejected" : "approver_role_or_site_required";
          notes.push("挂起执行现场已保存至模拟 Checkpointer");
          stage(2, approved ? "success" : "danger", approved ? "独立投放主管批准。"
            : input.approval === "self" ? "拒绝发起人自审，任务维持挂起。" : "投放主管驳回调整请求。",
          {initiator_id: input.staff, approver_id: approver, ...(approved ? {} : {reason: approvalReason}),
            "前置挂起快照读": "3 项只读均已过网关"},
          approved ? "已批准" : input.approval === "self" ? "拒绝自审" : "已驳回");
          if (!approved) {
            stage(3, "neutral", "审批未放行，未进入恢复前强校。", null, "未进入");
            stage(4, "neutral", "审批未放行，未向外部平台发起预算写调用（挂起前只读网关记录见展开）。",
              snapshotChecks, "写调用未发起");
            if (input.approval === "rejected") {
              boundaryDecision("terminate", approvalReason, "主管驳回，终止本次预算调整。");
            }
          } else {
            const latest = input.stale ? {...before, batch_state: "inventory_frozen", batch_version: batch.version + 1} : {...before};
            const changed = Object.keys(before).filter((key) => before[key] !== latest[key]).sort();
            const valid = canRead("恢复前强校") && latest.sku_status === "on_sale"
              && latest.batch_state === "inventory_available" && latest.group_status === "active"
              && latest.group_sku_id === latest.batch_sku_id && latest.group_site === latest.sku_site;
            const reassess = changed.length > 0 || !valid;
            stage(3, reassess ? "danger" : "success", reassess
              ? "挂起期间批次状态/版本已变，阻断续跑并提示重新评估。" : "商品在售，批次版本和广告组状态与挂起时一致。",
            {before, latest, changed_fields: changed}, reassess ? "阻断重评" : "强校通过");
            if (reassess) {
              stage(4, "neutral", "恢复前强校已阻断，未向外部平台发起预算写调用（前置只读网关记录见展开）。",
                gatewayChecks, "写调用未发起");
            } else {
              const args = {group_id: group.group_id, daily_budget: newBudget};
              const readback = commit("adjust_ad_budget", group.site, "sandbox-adjust-budget",
                args, () => { finalValue = newBudget; }, "read_ad_group",
                () => ({daily_budget: finalValue}), {daily_budget: newBudget}, input.retry);
              if (readback) notes.push("预算写入完成，平台回读一致");
            }
          }
        }
      }
    }
    const prefix = makePrefix(mounted);
    const rebuilds = added.length ? 1 : 0;
    const currentHash = await fingerprint(prefix);
    const baseHash = rebuilds ? await fingerprint(initialPrefix) : currentHash;
    const simResult = {
      action: input.action, stages, boundary, output, mounted, added, handovers, writes,
      oldBudget, requestedBudget: newBudget, finalValue, stockState,
      context: {
        prefix, prefix_hash: currentHash, prefix_rebuild_count: rebuilds, baseHash, config_version: task.version,
        diffSummary, updatedTailSlots,
        tail: [
          ["免压锚点", anchors], ["条目式摘要", []], ["Agent 任务笔记", notes], ["叶子 Skill 说明", skill],
          ["记忆简报", memory], ["事实卡", facts], ["最近 K 轮原文", recent], ["当次输入", currentInput],
        ],
      },
    };
    simResult.verdict = buildVerdict(simResult, input, demo);
    return simResult;
  }

  function element(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) {
      if (child !== null && child !== undefined) node.append(child instanceof Node ? child : String(child));
    }
    return node;
  }

  function badge(kind, text) { return element("span", "badge " + kind, element("i"), text); }
  function button(text, classes = "button") {
    const node = element("button", classes, text);
    node.type = "button";
    return node;
  }

  function expandable(label, body, className) {
    return element("details", className, element("summary", "", label), body);
  }

  const names = {
    staff_id: "员工 OBO", obo_staff_id: "透传员工 OBO", reason: "原因码", decision: "判定",
    rule_version: "规则版本", derived_from: "来源评测", regeneration_rounds: "重生成轮数",
    tool: "原子工具", tools: "原子工具", server: "MCP Server", profile: "执行域 Profile",
    status: "状态", item_index: "素材索引", code: "违规码", field: "字段", issues: "违规项",
    scoped_key: "scoped Key", whitelisted: "固定工具白名单", obo_present: "员工 OBO 已登记",
    scope_intersection: "Agent 作用域 ∩ 员工 OBO", checks: "校验项",
    effective_permissions: "实际生效权限", purpose: "调用用途", args: "调用参数",
    handle: "引用句柄", schema: "Schema", sample: "样本", summary: "摘要",
    row_count: "行数", idempotency_key: "幂等键", deduplicated: "重复键命中",
    write_count: "实际写入次数", expected: "预期值", actual: "实际回读值", receipt: "执行回执",
    first_receipt: "首次回执",
    before: "挂起时快照", latest: "恢复前最新", changed_fields: "变更字段",
    approver_id: "审批人", initiator_id: "发起人", thread_id: "线程 ID",
    config_version: "配置版本", batch_version: "批次版本", batch_state: "批次状态",
    group_budget: "广告组预算", daily_budget: "日预算", sku_status: "商品状态", group_status: "广告组状态",
    group_id: "广告组", batch_id: "批次", sku_id: "SKU", target_domain: "目标域",
    allowed_profiles: "允许角色", entity: "作用实体", target_entity: "作用实体",
    target_id: "目标实体 ID", signal: "转派信号", state: "业务状态",
    change: "变更说明", prefix_hash: "前缀哈希", prefix_rebuild_count: "前缀重建次数",
    level: "风险等级", offset: "分页偏移", next_offset: "下一页偏移",
    returned_ids: "本页记录 ID", fingerprint: "内容指纹",
    material_fingerprint: "素材整体指纹", before_fingerprint: "重生成前指纹",
    after_fingerprint: "重生成后指纹", targeted_issues: "定向修复违规码",
    agent_profile: "执行域 Profile", approval_facts: "挂起快照事实",
    group_site: "广告组站点", group_sku_id: "广告组绑定 SKU", batch_sku_id: "批次绑定 SKU",
    sku_site: "商品站点", site: "站点", resume_node: "恢复节点", result: "返回结果",
    added: "沿边补挂工具", handovers: "跨域转派项", new_state: "返回新状态",
    previous_state: "原前置状态", source_tool: "触发工具", visited: "图谱遍历记录",
    edge_state: "遍历状态边", hop: "跳数", matches_current_route: "满足本域三条件",
    invalid_conditions: "失效条件", subtask_id: "子任务 ID",
    target_tool_candidates: "目标域候选工具", role: "角色标识", domain: "所属业务域",
    output: "输出契约", forbidden_terms: "违禁词", required_label: "必填合规标签",
    input_schema: "入参 Schema", output_schema: "出参 Schema",
    properties: "字段定义", required: "必填项", type: "数据类型", items: "元素类型",
    version: "版本号", layers: "合并层级", values: "生效配置", ignored_overrides: "已忽略越界覆盖",
    layer: "来源层", channel: "记忆通道", preference: "生效偏好",
    material_id: "素材 ID", title: "标题", copy: "文案", format: "格式",
    composition: "面料成分", compliance_labels: "合规标签", canvas_id: "画布 ID",
    materials: "素材列表", assumption: "演示说明", path: "善后路径", draft: "降级产物",
    kind: "类型", request: "原始请求",
    task_id: "任务 ID", compliance_rules: "合规规则", global_redlines: "全局红线",
    objective: "任务目标", ontology_facts: "锁定本体字段", recent_turns: "保留原文轮数 K", tone: "表达语气",
  };

  function isHashLike(value) {
    return typeof value === "string" && /^(?:material:)?[0-9a-f]{64}$/.test(value);
  }

  function formatShortHash(value) {
    if (value.startsWith("material:")) {
      const hex = value.slice(9);
      return "material:" + hex.slice(0, 8) + "…" + hex.slice(-4);
    }
    return value.slice(0, 8) + "…" + value.slice(-4);
  }

  function copyText(text, btn) {
    const done = () => {
      btn.textContent = "已复制";
      setTimeout(() => { btn.textContent = "复制"; }, 1200);
    };
    if (globalThis.navigator?.clipboard?.writeText) {
      globalThis.navigator.clipboard.writeText(text).then(done).catch(() => {});
      return;
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.className = "sr-only";
    document.body.append(area);
    area.select();
    try { document.execCommand("copy"); done(); } catch {}
    area.remove();
  }

  function hashPill(value) {
    const copy = button("复制", "copy-btn");
    copy.title = "复制完整哈希：" + value;
    copy.addEventListener("click", (event) => {
      event.stopPropagation();
      copyText(value, copy);
    });
    const pill = element("span", "hash-pill", element("code", "", formatShortHash(value)), copy);
    pill.title = value;
    return pill;
  }

  function formatScalar(value) {
    if (isHashLike(value)) return hashPill(value);
    if (typeof value === "string" && enumLabels[value]) {
      return element("span", "", enumLabels[value] + " ", element("code", "tool-tag", value));
    }
    return element("code", "", value);
  }

  function structured(value) {
    if (Array.isArray(value)) {
      if (!value.length) return element("span", "muted", "—");
      const simple = value.every((item) => item === null || typeof item !== "object");
      return element(simple ? "div" : "ul", simple ? "inline-list" : "value-list",
        ...value.map((item) => {
          if (!simple) return element("li", "", structured(item));
          if (item === null) return element("code", "tool-tag", "—");
          if (isHashLike(item)) return hashPill(item);
          if (typeof item === "string" && enumLabels[item]) {
            return element("code", "tool-tag", enumLabels[item]);
          }
          return element("code", "tool-tag", item);
        }));
    }
    if (isRecord(value)) {
      if (!Object.keys(value).length) return element("span", "muted", "—");
      return element("dl", "value-map", ...Object.entries(value).map(([key, item]) =>
        element("div", "", element("dt", "", names[key] || key), element("dd", "", structured(item)))));
    }
    if (typeof value === "boolean") return badge(value ? "success" : "danger", value ? "是" : "否");
    if (value == null || value === "") return element("span", "muted", "—");
    return formatScalar(value);
  }

  function factCard(value) {
    if (isRecord(value) && value.handle) {
      return expandable("句柄化长返回 · " + value.summary.row_count + " 行（仅摘要与句柄进上下文）",
        structured({summary: value.summary, schema: value.schema, sample: value.sample, handle: value.handle}));
    }
    return expandable("查看本体事实卡详情", structured(value));
  }

  function isEmptySlotValue(value) {
    return value == null || value === "" || (Array.isArray(value) && value.length === 0)
      || (isRecord(value) && Object.keys(value).length === 0);
  }

  function slotContent(name, value) {
    if (name === "免压锚点" && isRecord(value)) {
      const {"否定约束": negatives, ...base} = value;
      return element("div", "", structured(base),
        negatives?.length ? element("p", "negative", "新增否定约束 · " + negatives.join("、")) : null);
    }
    if (name === "原子工具 Schema" && Array.isArray(value)) {
      return element("div", "",
        element("div", "inline-list", ...value.map((tool) => element("code", "tool-tag", tool.name))),
        expandable("展开工具入参与出参 Schema", structured(value)));
    }
    if (name === "事实卡" && Array.isArray(value) && value.length) {
      return element("div", "", ...value.map(factCard));
    }
    return structured(value);
  }

  function contextBlocks(context, collapseEmptyTail = false) {
    const {
      prefix, tail, prefix_hash: hash, prefix_rebuild_count: rebuilds, baseHash,
      diffSummary, updatedTailSlots = [],
    } = context;
    const updatedSet = new Set(updatedTailSlots);

    function makeSlotRow([name, value], index, isTail) {
      const isUpdated = isTail && updatedSet.has(name);
      const cls = "slot" + (name === "免压锚点" ? " anchor" : "") + (isUpdated ? " updated" : "");
      const labelNode = element("strong", "", name,
        isUpdated ? element("span", "slot-delta", "本轮更新") : null);
      return element("li", cls,
        element("span", "slot-number", String(index + 1).padStart(2, "0")),
        labelNode, element("div", "slot-content", slotContent(name, value)));
    }

    const prefixList = element("ol", "slot-list", ...(prefix || []).map((entry, idx) => makeSlotRow(entry, idx, false)));

    let tailContainer;
    if (collapseEmptyTail && Array.isArray(tail)) {
      const activeRows = [], emptyRows = [], emptyNames = [];
      tail.forEach((entry, idx) => {
        const row = makeSlotRow(entry, idx, true);
        if (isEmptySlotValue(entry[1]) && entry[0] !== "免压锚点" && entry[0] !== "当次输入") {
          emptyRows.push(row);
          emptyNames.push(String(idx + 1).padStart(2, "0") + " " + entry[0]);
        } else {
          activeRows.push(row);
        }
      });
      let foldNode = null;
      if (emptyRows.length) {
        const closedText = "展开其余 " + emptyRows.length + " 个当前为空的尾部槽位（" + emptyNames.join(" / ") + "）";
        const openText = "收起其余 " + emptyRows.length + " 个当前为空的尾部槽位";
        const details = expandable(closedText, element("ol", "slot-list", ...emptyRows));
        details.addEventListener("toggle", () => {
          const sum = details.querySelector("summary");
          if (sum) sum.textContent = details.open ? openText : closedText;
        });
        foldNode = element("div", "empty-slots-fold", details);
      }
      tailContainer = element("div", "", element("ol", "slot-list", ...activeRows), foldNode);
    } else {
      tailContainer = element("ol", "slot-list", ...(tail || []).map((entry, idx) => makeSlotRow(entry, idx, true)));
    }

    const stability = baseHash && (baseHash === hash ? badge("success", "与初始前缀一致") : badge("info", "沿边重建"));
    const prefixHeader = element("div", "context-title",
      element("h4", "", "🔒 前缀锁定区（保缓存）"),
      badge(rebuilds ? "info" : "success", Number.isInteger(rebuilds) ? "重建 " + rebuilds + " 次" : "重建次数未记录"));
    const hashes = element("div", "hash-panel",
      element("div", "inline-list", element("span", "field-label", "前缀哈希"), hashPill(hash), stability),
      baseHash && baseHash !== hash ? expandable("查看初始前缀哈希", hashPill(baseHash)) : null);
    const blocks = [];
    if (diffSummary) {
      blocks.push(element("div", "diff-banner" + (rebuilds ? " expanded" : ""), diffSummary));
    }
    blocks.push(
      element("section", "context-group", prefixHeader, hashes, prefixList),
      element("section", "context-group",
        element("div", "context-title tail-header",
          element("h4", "", "⚡ 尾部按步追加区（动态变化不破前缀）"),
          badge("neutral", "共 8 槽位")),
        tailContainer),
    );
    return blocks;
  }

  function renderPipelineRail(stages) {
    const iconFor = {success: "✓", info: "●", warning: "!", danger: "✕", neutral: "·"};
    return element("div", "pipeline-rail", ...stages.map((st, idx) =>
      element("div", "rail-step " + st.status,
        element("div", "rail-top",
          element("span", "rail-num", "0" + (idx + 1)),
          element("span", "rail-icon", iconFor[st.status] || "·")),
        element("div", "rail-title", railShortNames[idx] || st.title),
        element("div", "rail-state", st.label || statusText[st.status]))));
  }

  function stageList(stages) {
    return element("ol", "stage-list", ...stages.map((item, index) => element("li", "stage-item",
      element("span", "stage-index", index + 1),
      element("div", "stage-content", element("strong", "", item.title),
        item.message ? element("p", "", item.message) : null,
        item.details ? expandable("查看校验详情",
          Array.isArray(item.details) ? structured(item.details.map(({tool, purpose, ...rest}) => ({
            [tool + " · " + purpose]: rest,
          }))) : structured(item.details)) : null),
      badge(item.status, item.label || statusText[item.status]))));
  }

  function materialCards(output) {
    const issueMap = {
      COMPLIANCE_LABEL_MISSING: "初稿缺合规标签", FORBIDDEN_TERM: "命中违禁词或否定约束",
      ONTOLOGY_FACT_MISMATCH: "与商品本体不一致", REQUIRED_FIELD_MISSING: "缺少必填字段",
      OUTPUT_SCHEMA_INVALID: "结构不合 Schema", MATERIAL_MISSING: "缺少素材", MATERIAL_EXCESS: "数量超出要求",
    };
    const cards = output.items.map((item) => {
      const warning = item.remaining.length > 0;
      const style = warning ? "warning" : item.retained ? "success" : "info";
      const stateLabel = warning ? "违规未修复" : item.retained ? "保留原对象" : "仅重跑此套";
      const mat = item.material || {};
      const compText = isRecord(mat.composition)
        ? Object.entries(mat.composition).map(([k, v]) => k + " " + v + "%").join(" · ") : "";
      const hasLabel = Array.isArray(mat.compliance_labels) && mat.compliance_labels.length > 0;

      return element("article", "material-card " + style,
        element("div", "material-top",
          element("h4", "", "第 " + item.item + " 套"),
          badge(style, stateLabel)),
        element("div", "material-preview-title", mat.title || ("素材 " + item.item)),
        element("div", "material-preview-copy", mat.copy || ""),
        compText ? element("div", "inline-list",
          element("code", "tool-tag", compText),
          badge(hasLabel ? "success" : "danger", hasLabel ? ("✓ " + mat.compliance_labels[0]) : "✕ 缺合规标签")) : null,
        element("div", "material-meta",
          item.issues.length ? element("span", "", "经历：" + item.issues.map((i) => issueMap[i.code] || i.code).join("、")
            + (item.regenerationCount ? " ➔ 重做 " + item.regenerationCount + " 次" : ""))
            : element("span", "", "经历：初稿一次达标，未重跑"),
          expandable("查看对象指纹", element("div", "",
            hashPill(item.currentHash),
            !item.retained ? element("div", "", element("span", "", "初稿："), hashPill(item.initialHash)) : null))));
    });
    const summary = output.status === "cleared"
      ? badge("success", "终检放行 · 可写画布")
      : badge("warning", "超上限 · 降级草稿转人工");
    return element("section", "showcase-box",
      element("div", "showcase-head",
        element("div", "",
          element("h4", "", "⑥ 输出拦截规则引擎 · 3 套素材逐套把关结果"),
          element("code", "", "规则版本 " + output.version + "（源自灰度评测）· 重生成 " + output.rounds + " / " + output.limit + " 轮")),
        summary),
      element("div", "item-grid", ...cards));
  }

  function budgetShowcase(result) {
    return element("section", "showcase-box",
      element("div", "showcase-head",
        element("h4", "", "广告组日预算执行与回读账本"),
        badge("neutral", "合成演示假设")),
      element("div", "ledger-grid",
        element("div", "ledger-cell", element("span", "", "调整前日预算"), element("strong", "", String(result.oldBudget))),
        element("div", "ledger-cell", element("span", "", "平台实际回读值"), element("strong", "", String(result.finalValue))),
        element("div", "ledger-cell", element("span", "", "外部实际写入次数"), element("strong", "", result.writes + " 次"))));
  }

  function sandboxView(result) {
    const v = result.verdict;
    const header = element("div", "verdict-header",
      element("div", "prompt-bubble-row",
        element("span", "actor-tag", v.actor),
        element("span", "prompt-bubble", v.promptText)),
      element("div", "verdict-banner tone-" + v.tone,
        element("div", "verdict-main",
          element("h3", "", v.headline),
          element("p", "", v.explain)),
        badge(v.tone === "success" ? "success" : v.tone === "warning" ? "warning" : "danger", v.badgeLabel)),
      renderPipelineRail(result.stages));

    const lockedCount = (result.mounted?.length || 0) - (result.added?.length || 0);
    const jumpLink = element("a", "jump-link", "查看下方 16 个工具全景图谱 ↓");
    jumpLink.href = "#capabilities";
    const graphJump = element("div", "graph-jump-bar",
      element("div", "inline-list",
        badge("success", "锁入前缀 " + Math.max(0, lockedCount)),
        result.added?.length ? badge("info", "沿边补挂 " + result.added.length) : null,
        result.handovers?.length ? badge("warning", "交主控转派 " + result.handovers.length) : null),
      jumpLink);

    const col1 = element("div", "result-column",
      element("div", "panel-title", element("h3", "", "左栏：上下文窗口装配透视"),
        badge("neutral", result.context.config_version)),
      ...contextBlocks(result.context, true),
      graphJump);

    const col2 = element("div", "result-column",
      element("div", "panel-title", element("h3", "", "右栏：业务产物与 7 关治理明细"),
        badge("neutral", "Agent 作用域 ∩ 员工 OBO")));

    if (result.output) col2.append(materialCards(result.output));
    if (result.action === "budget") col2.append(budgetShowcase(result));
    if (result.boundary) {
      const {path, reason, message} = result.boundary;
      col2.append(element("div", "callout warning",
        element("strong", "", "边界 Agent 善后处置 · " + (enumLabels[path] || path)),
        message, element("p", "", element("code", "", reason))));
    }
    if (result.handovers.length) {
      col2.append(element("div", "callout warning", element("strong", "", "跨域写操作隔离 · 交主控转派"),
        ...result.handovers.map((tool) => element("p", "", element("code", "", "handover_to_master"),
          " · " + tool.name + " ➔ 派发给 " + (domainNames[tool.domain] || tool.domain)))));
    }
    col2.append(stageList(result.stages));

    const cols = element("div", "workbench-columns", col1, col2);
    byId("sandbox-result").replaceChildren(header, cols);
  }

  const serverNames = {
    product_inventory: "商品与库存主数据", multimodal_kb: "多模态智库与素材",
    customer_canvas: "客户画像与画布资产", external_platform: "外部平台执行",
  };
  const domainNames = {content: "内容域", advertising: "投放域", supply_chain: "供应链域"};

  function renderGraph(fixtures, result) {
    const highlight = new Map();
    for (const tool of result?.mounted || []) highlight.set(tool.name, ["success", "锁入前缀"]);
    for (const tool of result?.added || []) highlight.set(tool.name, ["info", "沿边补挂"]);
    for (const tool of result?.handovers || []) highlight.set(tool.name, ["warning", "交主控转派"]);
    const groups = Object.entries(fixtures.servers);
    const count = groups.reduce((total, [, tools]) => total + tools.length, 0);
    byId("graph-description").textContent = groups.length + " 个共享 MCP Server · " + count + " 个原子工具（挂载高亮随上方沙盒实时联动）";
    const formatList = (items) => items.map((item) => enumLabels[item] || item).join("、");
    byId("graph").replaceChildren(...groups.map(([id, tools]) => element("section", "server",
      element("div", "server-header", element("h3", "", serverNames[id] || id), element("code", "", id)),
      ...tools.map((tool) => {
        const [kind, label] = highlight.get(tool.name) || ["neutral", "未挂载"];
        const riskBadge = badge(riskTones[tool.risk_level] || "neutral", riskNames[tool.risk_level] || tool.risk_level);
        const cardMeta = element("dl", "value-map",
          element("div", "", element("dt", "", "作用实体"), element("dd", "", formatList(tool.target_entities))),
          element("div", "", element("dt", "", "前置状态"), element("dd", "", formatList(tool.precondition_states))),
          element("div", "", element("dt", "", "产出物"), element("dd", "", formatList(tool.output_states))),
          element("div", "", element("dt", "", "权限角色"), element("dd", "", formatList(tool.allowed_profiles))),
          element("div", "", element("dt", "", "风险等级"), element("dd", "", riskBadge)));
        return element("article", "tool-card " + kind,
          element("div", "tool-card-top", element("h4", "", tool.name), badge(kind, label)),
          cardMeta);
      }))));
  }

  const traceNames = {
    composite: "跨岗复合请求", inventory_frozen: "库存冻结扩展", assistant_blocked: "助理前置早拦",
    stale_approval: "恢复前提变更", persistent_output: "输出降级草稿",
  };

  const eventText = {
    task_config_snapshot: (d) => "固化四层任务配置 " + d.version,
    entity_linked: (d) => "锁定实体 " + d.target_id,
    master_dispatch: (d) => "主控派发子任务至 " + (domainNames[d.target_domain] || d.target_domain),
    atomic_tools_routed: (d) => "按实体、状态与角色筛出 " + d.tools.length + " 个原子工具",
    context_locked: (d) => "锁定子任务前缀并装配尾部 · " + d.change,
    context_updated: (d) => "更新上下文尾部（前缀未变）· " + d.change,
    context_rebuilt: (d) => "沿边补挂重建前缀 · " + d.change,
    profile_check: (d) => (d.decision === "allow" ? "Profile 放行 " : "Profile 前置拦截 ") + d.tool,
    risk_classified: (d) => (riskNames[d.level] || d.level) + " · " + d.tool,
    gateway_check: (d) => (d.decision === "allow" ? "网关交集放行 " : "网关拒绝 ") + d.tool,
    mcp_read: (d) => "MCP 返回 " + d.tool + " 查询结果",
    mcp_write_receipt: (d) => (d.deduplicated ? "幂等重试命中已有回执 · " : "收到写入回执 · ") + d.tool,
    tool_result_handle: (d) => "长返回转句柄 · " + d.summary.row_count + " 行落临时存储",
    tool_handle_page: (d) => "凭句柄按需分页读取 · 偏移 " + d.offset,
    capability_expansion: (d) => "状态变为 " + (enumLabels[d.new_state] || d.new_state) + "，沿边筛工具",
    handover_to_master: (d) => "跨域写工具 " + d.tool + " 交主控转派",
    approval_suspended: () => "高危操作 interrupt 挂起并存 Checkpointer",
    approval_decision: (d) => ({approved: "独立主管批准", denied: "本人自审被拒", rejected: "主管驳回"}[d.decision] || d.decision),
    approval_resume_check: (d) => d.status === "reassess" ? "前提已变，阻断恢复（reassess）" : "批次版本与对象状态强校通过",
    external_state_changed: (d) => "挂起期间外部状态变为 " + (enumLabels[d.change] || d.change),
    agent_loop_output: (d) => "生成第 " + d.item_index + " 套素材",
    output_intercepted: (d) => "⑥ 抓出 " + d.issues.length + " 项违规打回",
    agent_loop_regenerated: (d) => "仅局部重跑违规的第 " + d.item_index + " 套",
    output_cleared: () => "⑥ 终检通过放行",
    manual_review: () => "重生成达上限，降级草稿转人工",
    canvas_withheld: () => "未过终检，拦停画布写入",
    boundary_decision: (d) => "边界 Agent 善后：" + (enumLabels[d.path] || d.path),
    readback_match: (d) => "平台回读与预期一致 · " + d.tool,
    readback_alert: (d) => "平台回读不一致告警 · " + d.tool,
  };

  function summaryFor(event) {
    return eventText[event.kind]?.(event.detail) || "记录 " + event.kind + " 事件";
  }

  // Extract key highlight milestones for one-click jump in each trace
  function buildMilestones(allEvents) {
    const rules = [
      {label: "🔒 锁前缀装配", match: (e) => e.kind === "context_locked"},
      {label: "📦 32行长返回转句柄", match: (e) => e.kind === "tool_result_handle"},
      {label: "📌 改免压锚点不破缓存", match: (e) => e.kind === "context_updated" && String(e.detail?.change).includes("免压锚点")},
      {label: "🛡 ⑥ 拦截违规打回", match: (e) => e.kind === "output_intercepted"},
      {label: "🔧 仅局部重跑第2套", match: (e) => e.kind === "agent_loop_regenerated"},
      {label: "⏸ 高危挂起审批", match: (e) => e.kind === "approval_suspended"},
      {label: "🚫 拒绝本人自审", match: (e) => e.kind === "approval_decision" && e.detail?.decision === "denied"},
      {label: "✅ 幂等重试去重", match: (e) => e.kind === "mcp_write_receipt" && e.detail?.deduplicated === true},
      {label: "🔀 冻结沿边扩展", match: (e) => e.kind === "capability_expansion"},
      {label: "📤 跨域调拨转派", match: (e) => e.kind === "handover_to_master"},
      {label: "🛑 Profile 早拦", match: (e) => e.kind === "profile_check" && e.detail?.decision === "deny"},
      {label: "⚠️ 前提已变阻断恢复", match: (e) => e.kind === "approval_resume_check" && e.detail?.status === "reassess"},
      {label: "📝 超上限降级草稿", match: (e) => e.kind === "manual_review"},
    ];
    const items = [];
    for (const rule of rules) {
      const found = allEvents.find(rule.match);
      if (found) items.push({label: rule.label + " #" + found.sequence, sequence: found.sequence});
    }
    return items;
  }

  const state = {
    report: null, fixtures: null, sources: {report: null, fixtures: null}, loadErrors: {},
    trace: "composite", phase: "", index: 0, preset: "composite", branch: "content", request: 0,
    toggles: {negative: true, stale: false, retry: true},
  };

  const violationLabels = {
    COMPLIANCE_LABEL_MISSING: "缺必填合规标签", FORBIDDEN_TERM: "命中违禁词或否定约束",
    ONTOLOGY_FACT_MISMATCH: "与商品本体不一致", REQUIRED_FIELD_MISSING: "缺少必填字段",
    OUTPUT_SCHEMA_INVALID: "结构不合 Schema", MATERIAL_MISSING: "缺少素材", MATERIAL_EXCESS: "数量超出要求",
  };

  function issueTable(issues) {
    return element("div", "inline-list", ...issues.map((issue) => badge("warning",
      "第 " + issue.item_index + " 套 · " + (violationLabels[issue.code] || issue.code)
      + "（" + (names[issue.field] || issue.field) + "）")));
  }

  function traceDetails(event) {
    const parts = [element("h3", "", "#" + event.sequence + " · " + event.kind),
      element("p", "", event.stage + "阶段 · " + summaryFor(event))];
    const {prefix, tail, issues, loop_state: loop, ...rest} = event.detail;
    if (issues) parts.push(issueTable(issues));
    if (Array.isArray(prefix) && Array.isArray(tail)) parts.push(...contextBlocks(event.detail, false));
    parts.push(structured(rest));
    if (loop) {
      const {prefix: loopPrefix, tail: loopTail, ...metadata} = loop;
      const context = Array.isArray(loopPrefix) && Array.isArray(loopTail)
        ? contextBlocks({...loop, prefix_rebuild_count: event.detail.prefix_rebuild_count ?? "—"}, false) : [];
      parts.push(expandable("查看 Checkpointer 挂起执行现场", element("div", "", structured(metadata), ...context),
        "structured-details"));
    }
    parts.push(expandable("查看原始事件 JSON", element("pre", "", JSON.stringify(event, null, 2)), "raw"));
    byId("event-detail").replaceChildren(...parts);
  }

  function replayEvents() {
    const events = state.report?.traces[state.trace] || [];
    return state.phase ? events.filter((event) => event.stage === state.phase) : events;
  }

  function syncMilestoneActive(currentSeq) {
    const wrap = byId("trace-milestones");
    if (!wrap) return;
    for (const btn of wrap.querySelectorAll(".milestone-btn")) {
      btn.classList.toggle("active", Number(btn.dataset.seq) === currentSeq);
    }
  }

  function renderEventSelection(events, scroll = false) {
    const current = events[state.index];
    const list = byId("event-list");
    Array.from(list.querySelectorAll("button")).forEach((item, index) => {
      if (index === state.index) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    byId("step-count").textContent = events.length ? (state.index + 1) + " / " + events.length : "0 / 0";
    byId("prev").disabled = state.index === 0 || !current;
    byId("next").disabled = state.index + 1 >= events.length || !current;
    syncMilestoneActive(current?.sequence);
    if (current) traceDetails(current);
    else byId("event-detail").replaceChildren(element("p", "empty",
      state.report ? "当前阶段没有事件。" : "加载 report.json 后可以逐步回放。"));
    byId("event-detail").scrollTop = 0;
    if (scroll && current) {
      const selected = list.querySelector('[aria-current="step"]');
      if (selected) {
        const listBox = list.getBoundingClientRect(), itemBox = selected.getBoundingClientRect();
        if (itemBox.top < listBox.top) list.scrollTop -= listBox.top - itemBox.top;
        if (itemBox.bottom > listBox.bottom) list.scrollTop += itemBox.bottom - listBox.bottom;
      }
    }
  }

  function renderMilestones() {
    const wrap = byId("trace-milestones");
    if (!wrap) return;
    const allEvents = state.report?.traces[state.trace] || [];
    const milestones = buildMilestones(allEvents);
    if (!milestones.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    wrap.replaceChildren(
      element("span", "milestone-label", "✨ 关键看点直达："),
      ...milestones.map((m) => {
        const btn = button(m.label, "milestone-btn");
        btn.dataset.seq = String(m.sequence);
        btn.addEventListener("click", () => {
          if (state.phase) {
            state.phase = "";
            byId("phase").value = "";
            const hint = byId("phase-hint");
            if (hint) hint.hidden = true;
            renderReplay();
          }
          const events = replayEvents();
          const targetIdx = events.findIndex((e) => e.sequence === m.sequence);
          if (targetIdx >= 0) {
            state.index = targetIdx;
            renderEventSelection(events, true);
          }
        });
        return btn;
      }),
    );
  }

  function renderReplay() {
    const events = replayEvents();
    const list = byId("event-list");
    list.replaceChildren(...events.map((event, index) => {
      const node = button("", "event-button");
      node.append(element("span", "event-seq", String(event.sequence).padStart(3, "0")),
        element("span", "",
          element("span", "event-meta", badge("neutral", event.stage), element("code", "", event.kind)),
          element("span", "event-copy", summaryFor(event))));
      node.addEventListener("click", () => {
        state.index = index;
        renderEventSelection(events);
      });
      return element("li", "", node);
    }));
    list.scrollTop = 0;
    renderEventSelection(events);
  }

  const phaseOrder = ["", "进入", "路由", "调工具前", "拿到工具返回", "输出前", "提交"];

  function updatePhaseOptions(id) {
    const events = state.report?.traces[id] || [];
    const counts = new Map();
    for (const event of events) counts.set(event.stage, (counts.get(event.stage) || 0) + 1);
    const select = byId("phase");
    const hint = byId("phase-hint");
    let resetMessage = "";
    if (state.phase && !counts.get(state.phase)) {
      resetMessage = "当前 Trace 无「" + state.phase + "」阶段事件，已自动切回全部";
      state.phase = "";
    }
    Array.from(select.options).forEach((option, idx) => {
      const phaseName = phaseOrder[idx] ?? option.value;
      option.value = phaseName;
      const count = phaseName ? (counts.get(phaseName) || 0) : events.length;
      option.textContent = (phaseName || "全部") + " (" + count + ")";
      option.disabled = Boolean(phaseName && count === 0);
    });
    select.value = state.phase;
    if (hint) {
      hint.textContent = resetMessage;
      hint.hidden = !resetMessage;
    }
  }

  function changeTrace(id, focus = false) {
    state.trace = id;
    state.index = 0;
    for (const tab of byId("trace-tabs").querySelectorAll('[role="tab"]')) {
      const selected = tab.dataset.trace === id;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) {
        byId("trace-panel").setAttribute("aria-labelledby", tab.id);
        if (focus) tab.focus();
      }
    }
    updatePhaseOptions(id);
    renderMilestones();
    renderReplay();
  }

  function splitMetricTitle(raw) {
    const match = raw.match(/^(.*?)（([^）]+)）$/);
    if (!match) return {title: raw, note: ""};
    const note = match[2].replace("预算为合成演示假设", "合成演示假设");
    return {title: match[1], note};
  }

  function renderReport() {
    const report = state.report;
    byId("metrics").replaceChildren(...(report ? report.readme_metrics.map((row) => {
      const {title, note} = splitMetricTitle(row.metric);
      return element("article", "metric",
        element("div", "metric-head",
          element("div", "metric-name", title),
          note ? element("span", "metric-note", note) : null),
        element("strong", "metric-value", row.value));
    }) : [element("p", "empty", "加载 report.json 后显示真实运行指标。")]));
    const ids = Object.keys(traceNames).filter((id) => report?.traces[id]);
    byId("phase").disabled = !ids.length;
    byId("trace-tabs").replaceChildren(...ids.map((id) => {
      const count = report?.traces[id]?.length || 0;
      const tab = button(traceNames[id], "chip");
      tab.append(element("code", "", count + "步"));
      tab.id = "trace-" + id;
      tab.dataset.trace = id;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "trace-panel");
      tab.addEventListener("click", () => changeTrace(id));
      tab.addEventListener("keydown", (event) => {
        const current = ids.indexOf(id);
        const target = {ArrowLeft: (current + ids.length - 1) % ids.length,
          ArrowRight: (current + 1) % ids.length, Home: 0, End: ids.length - 1}[event.key];
        if (target === undefined) return;
        event.preventDefault();
        changeTrace(ids[target], true);
      });
      return tab;
    }));
    changeTrace(ids.includes(state.trace) ? state.trace : ids[0]);
  }

  function step(delta) {
    const events = replayEvents();
    const next = state.index + delta;
    if (next < 0 || next >= events.length) return;
    state.index = next;
    renderEventSelection(events, true);
  }

  const presets = {
    composite: {
      index: "故事 01", tag: "缓存锁定 + 局部修复", tagTone: "success",
      label: "跨岗做素材与高危调预算",
      quote: "“出 3 套大衣素材（别提某竞品），并把日预算从 500 调到 1200”",
      branches: {
        content: {label: "支线 A · 内容域出素材（漏标签局部重做）", action: "content", negative: true, contentMode: "repair"},
        budget: {label: "支线 B · 投放域调预算（主管审批 + 幂等重试）", action: "budget", approval: "supervisor", retry: true},
      },
    },
    inventory_frozen: {
      index: "故事 02", tag: "沿边补挂 + 跨域隔离", tagTone: "info",
      label: "查出库存冻结动态扩展工具",
      quote: "“看一下这批大衣现在能不能投？” ➔ 返回库存已冻结",
      action: "stock", stockMode: "frozen",
    },
    assistant_blocked: {
      index: "故事 03", tag: "第一关早拦转草稿", tagTone: "warning",
      label: "只读助理越权调预算被早拦",
      quote: "助理申请调高预算 ➔ Profile 当场拦截转草稿，0 次打扰主管",
      action: "budget", staff: "STAFF-ASSISTANT",
    },
    fallbacks: {
      index: "故事 04", tag: "防状态错位与死循环", tagTone: "danger",
      label: "挂起期间改版阻断 & 违规降级",
      quote: "审批等待时批次突然冻结，或素材持续违规达上限怎么兜底？",
      branches: {
        budget: {label: "兜底 A · 挂起期间批次冻结（恢复强校阻断）", action: "budget", stale: true},
        content: {label: "兜底 B · 持续违规达上限（自动降级人工草稿）", action: "content", contentMode: "persistent"},
      },
    },
  };
  const defaults = {
    staff: "STAFF-CAMPAIGN", action: "content", negative: false, contentMode: "repair",
    stockMode: "normal", approval: "supervisor", stale: false, retry: false,
  };
  const fields = {staff: "actor", action: "action", negative: "negative", contentMode: "content-mode",
    stockMode: "stock-mode", approval: "approval-mode", stale: "stale", retry: "retry"};

  function syncSegPills() {
    for (const [selectId, groupId] of [["actor", "actor-pills"], ["action", "action-pills"]]) {
      const current = byId(selectId)?.value;
      const group = byId(groupId);
      if (!group) continue;
      for (const btn of group.querySelectorAll(".seg-btn")) {
        btn.setAttribute("aria-checked", String(btn.dataset.value === current));
      }
    }
  }

  function syncPresetControls() {
    for (const node of byId("presets").querySelectorAll(".story-card")) {
      node.setAttribute("aria-pressed", String(node.dataset.preset === state.preset));
    }
    const branches = presets[state.preset]?.branches;
    byId("branches").hidden = !branches;
    byId("branch-buttons").replaceChildren(...Object.entries(branches || {}).map(([id, branch]) => {
      const node = button(branch.label, "chip");
      node.setAttribute("aria-pressed", String(id === state.branch));
      node.addEventListener("click", () => applyPreset(state.preset, id, true));
      return node;
    }));
    syncSegPills();
  }

  function applyPreset(id, branch, focusBranch = false) {
    const preset = presets[id];
    const chosen = branch || Object.keys(preset.branches || {})[0];
    const values = {...defaults, ...(chosen ? preset.branches[chosen] : preset)};
    state.preset = id;
    state.branch = chosen;
    state.toggles = {
      negative: Boolean(values.negative),
      stale: Boolean(values.stale),
      retry: Boolean(values.retry),
    };
    for (const [key, field] of Object.entries(fields)) {
      const node = byId(field);
      if (node.type === "checkbox") node.checked = values[key];
      else node.value = values[key];
    }
    syncPresetControls();
    if (focusBranch) byId("branch-buttons").querySelector('[aria-pressed="true"]')?.focus();
    updateSandbox();
  }

  function syncCheckbox(id, key, allowed) {
    const node = byId(id);
    node.disabled = !allowed;
    node.checked = allowed ? Boolean(state.toggles[key]) : false;
    return node.checked;
  }

  function readControls(fixtures) {
    const input = Object.fromEntries(Object.entries(fields).map(([key, id]) => {
      const node = byId(id);
      return [key, node.type === "checkbox" ? node.checked : node.value];
    }));
    for (const action of Object.keys(actionInfo)) {
      const group = byId("options-" + action);
      group.hidden = action !== input.action;
      group.querySelectorAll("select, input").forEach((node) => { node.disabled = group.hidden; });
    }
    const {profile, tool} = actionInfo[input.action];
    const toolManifest = Object.values(fixtures.servers).flat().find((entry) => entry.name === tool);
    const grants = employeeGrants(fixtures, input.staff);
    const employeeSites = fixtures.employees[input.staff]?.sites || [];
    const sameSite = employeeSites.includes(fixtures.ontology.products[fixtures.demo.sku_id].site);
    const canWriteBudget = input.action === "budget"
      && !profileReason(toolManifest, profile, fixtures.agent_profiles[profile], grants);
    if (input.action === "budget") {
      byId("approval-mode").disabled = !canWriteBudget || !sameSite;
      const canStale = canWriteBudget && sameSite && input.approval === "supervisor";
      input.stale = syncCheckbox("stale", "stale", canStale);
      const canRetry = canStale && !input.stale;
      input.retry = syncCheckbox("retry", "retry", canRetry);
    }
    const canReadHistory = sameSite && grants.has("product:read") && grants.has("material:read");
    if (input.action === "content") {
      byId("content-mode").disabled = !canReadHistory;
      input.negative = syncCheckbox("negative", "negative", canReadHistory);
    }
    const hint = byId("control-hint");
    hint.textContent = !sameSite
      ? "当前身份属于其他站点（demo_other_shop），将在权限网关 OBO 站点校验阶段被硬拦截。"
      : input.action === "budget" && !canWriteBudget
        ? "当前身份缺少预算写权限，已在 Profile 第一关拦截并降级草稿，后续审批与重试开关自动关闭。"
        : input.action === "content" && !canReadHistory
          ? "当前身份未获素材智库读取权限，已在权限网关交集校验阶段被拦截，生成扰动开关自动关闭。"
          : input.action === "content" && !grants.has("canvas:write")
            ? "当前身份可读取素材并过 ⑥ 检查，但缺少 Canvas 写权限，将在 Profile 阶段拦截。"
            : input.action === "budget" && byId("retry").disabled
              ? "提示：只有在「投放主管批准」且未勾选「批次冻结改版」时，才会走到外部写入与超时幂等重试环节。" : "";
    hint.hidden = !hint.textContent;
    syncSegPills();
    return input;
  }

  async function updateSandbox() {
    const request = ++state.request;
    const region = byId("sandbox-result");
    const fixtures = state.fixtures;
    if (!fixtures) return;
    region.setAttribute("aria-busy", "true");
    try {
      const result = await simulate(fixtures, readControls(fixtures));
      if (request !== state.request) return;
      sandboxView(result);
      renderGraph(fixtures, result);
    } catch {
      if (request !== state.request) return;
      region.replaceChildren(element("p", "empty", "无法演算，请加载与当前 Demo 配套的合成配置。"));
      renderGraph(fixtures);
    } finally {
      if (request === state.request) region.setAttribute("aria-busy", "false");
    }
  }

  function renderSegmentedButtons(containerId, selectId, options) {
    const select = byId(selectId);
    const group = byId(containerId);
    select.replaceChildren(...options.map(([title, , val]) => new Option(title, val)));
    if (!group) return;
    group.replaceChildren(...options.map(([title, subtitle, val]) => {
      const btn = button("", "seg-btn");
      btn.setAttribute("role", "radio");
      btn.dataset.value = val;
      btn.append(element("strong", "", title), element("small", "", subtitle));
      btn.addEventListener("click", () => {
        if (select.disabled) return;
        select.value = val;
        select.dispatchEvent(new Event("change", {bubbles: true}));
      });
      return btn;
    }));
  }

  function setupSandbox() {
    const fixtures = state.fixtures;
    byId("sandbox-fields").disabled = !fixtures;
    if (!fixtures) {
      byId("presets").replaceChildren();
      byId("branches").hidden = true;
      byId("sandbox-result").setAttribute("aria-busy", "false");
      byId("sandbox-result").replaceChildren(element("p", "empty", "加载 synthetic_fixtures.json 后可实时演算。"));
      byId("graph").replaceChildren(element("p", "empty", "加载 synthetic_fixtures.json 后显示原子工具。"));
      return;
    }
    const demo = fixtures.demo;
    const oldBudget = fixtures.ontology.ad_groups[demo.group_id].daily_budget;

    const actorOpts = [
      ["投放员工", "本站全读写 · STAFF-CAMPAIGN", "STAFF-CAMPAIGN"],
      ["内容员工", "可写画布 / 无调预算权", "STAFF-CONTENT"],
      ["只读助理", "无写权 / 缺素材库权", "STAFF-ASSISTANT"],
    ];
    if (fixtures.employees["STAFF-OTHER-SITE"]) {
      actorOpts.push(["异站员工", "过 Profile / 网关站点隔离", "STAFF-OTHER-SITE"]);
    }
    renderSegmentedButtons("actor-pills", "actor", actorOpts.filter(([, , id]) => fixtures.employees[id]));

    const actionOpts = [
      ["出 " + demo.requested_material_count + " 套大衣素材", "内容域 · 缓存与 ⑥ 局部重做", "content"],
      ["查大衣库存状态", "内容域 · 冻结沿边扩展", "stock"],
      ["调日预算 " + oldBudget + " → " + demo.desired_daily_budget, "投放域 · 高危审批与幂等", "budget"],
    ];
    renderSegmentedButtons("action-pills", "action", actionOpts);

    byId("negative").nextElementSibling.textContent = "中途追一句「" + demo.negative_constraint + "」（测试前缀缓存）";

    byId("presets").replaceChildren(...Object.entries(presets).map(([id, preset]) => {
      const card = button("", "story-card");
      card.dataset.preset = id;
      card.append(
        element("div", "story-top",
          element("span", "story-index", preset.index),
          badge(preset.tagTone, preset.tag)),
        element("h3", "", preset.label),
        element("p", "story-quote", preset.quote),
      );
      card.addEventListener("click", () => applyPreset(id));
      return card;
    }));
    applyPreset(presets[state.preset] ? state.preset : "composite", state.branch);
  }

  const validate = {
    report: (data) => isRecord(data) && Array.isArray(data.readme_metrics)
      && data.readme_metrics.every((row) => isRecord(row) && typeof row.metric === "string" && typeof row.value === "string")
      && isRecord(data.traces) && Object.keys(traceNames).every((id) => Array.isArray(data.traces[id])
        && data.traces[id].every((event) => isRecord(event) && event.trace_id === id
          && typeof event.kind === "string" && isRecord(event.detail))),
    fixtures: (data) => isRecord(data) && ["config", "demo", "ontology", "servers", "agent_profiles",
      "obo_roles", "employees", "output_rules"].every((key) => isRecord(data[key]))
      && data.assumption === assumptions
      && Boolean(data.ontology.products?.[data.demo.sku_id] && data.ontology.ad_groups?.[data.demo.group_id]
        && data.ontology.batches?.[data.demo.batch_id] && data.employees["STAFF-CAMPAIGN"]
        && data.employees["STAFF-ASSISTANT"]),
  };

  function renderSource() {
    const {report, fixtures, sources, loadErrors} = state;
    const missing = [];
    if (!report) missing.push("results/report.json");
    if (!fixtures) missing.push("data/synthetic_fixtures.json");
    const error = Object.values(loadErrors).filter(Boolean).join(" ");
    const status = byId("source-status");
    status.className = "badge " + (missing.length ? "warning" : "success");
    const sourceLabel = missing.length
      ? ("等待数据：" + missing.join(" / "))
      : ("数据就绪 · 报告" + sources.report + " / 配置" + sources.fixtures);
    status.replaceChildren(element("i"), sourceLabel);
    byId("data-message").hidden = !missing.length && !error;
    byId("upload-fixtures").hidden = Boolean(fixtures && !loadErrors.fixtures);
    const action = location.protocol === "file:"
      ? "直接打开文件时，浏览器可能拦截自动读取。可手动选择本地 JSON，或运行 make serve。"
      : "请先运行 make demo 生成报告，再刷新页面，或手动选择本地文件。";
    byId("load-hint").textContent = [error, missing.length ? "等待读取 " + missing.join(" 和 ") + "。 " + action : ""]
      .filter(Boolean).join(" ");
  }

  async function acceptFile(kind, file) {
    if (!file) return;
    try {
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
      if (!validate[kind](data)) throw new Error("文件结构与当前 Demo 不符。");
      state[kind] = data;
      state.sources[kind] = "手动加载";
      state.loadErrors[kind] = "";
      if (kind === "report") renderReport();
      else setupSandbox();
    } catch {
      state.loadErrors[kind] = "无法读取所选" + (kind === "report" ? "报告" : "配置") + "，请选择此 Demo 的 JSON 文件。";
    }
    renderSource();
  }

  async function fetchData(kind) {
    try {
      const response = kind === "report"
        ? await fetch("../results/report.json", {cache: "no-store"})
        : await fetch("../data/synthetic_fixtures.json", {cache: "no-store"});
      if (!response.ok) return;
      const data = await response.json();
      if (!state[kind] && validate[kind](data)) {
        state[kind] = data;
        state.sources[kind] = "已加载";
        if (kind === "report") renderReport();
        else setupSandbox();
      }
    } catch {
      // File picker fallback remains available when opened directly from disk.
    }
  }

  function bind() {
    for (const kind of ["report", "fixtures"]) {
      const input = byId(kind + "-file");
      byId("upload-" + kind).addEventListener("click", () => input.click());
      input.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        acceptFile(kind, file);
      });
    }
    byId("sandbox-fields").addEventListener("change", (event) => {
      const target = event.target;
      for (const [key, field] of Object.entries(fields)) {
        if (target.id === field && target.type === "checkbox") {
          state.toggles[key] = target.checked;
        }
      }
      state.preset = null;
      state.branch = null;
      syncPresetControls();
      updateSandbox();
    });
    byId("phase").addEventListener("change", (event) => {
      state.phase = event.target.value;
      state.index = 0;
      const hint = byId("phase-hint");
      if (hint) hint.hidden = true;
      renderReplay();
    });
    byId("prev").addEventListener("click", () => step(-1));
    byId("next").addEventListener("click", () => step(1));
    byId("replay").addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || event.target.closest("select, input, textarea, [role=tab]")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    });
  }

  bind();
  Promise.allSettled([fetchData("report"), fetchData("fixtures")]).then(() => {
    if (!state.report) renderReport();
    if (!state.fixtures) setupSandbox();
    renderSource();
  });
})();

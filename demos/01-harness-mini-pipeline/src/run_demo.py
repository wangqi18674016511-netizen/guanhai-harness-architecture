"""Run the synthetic Harness traces and generate a deterministic report."""

import json
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory

from . import fingerprint
from .capability_graph import CapabilityGraph
from .context_engine import ContextWindow, TaskConfigSnapshot, ToolResultStore
from .event_log import EventLog
from .governance import Caller, Governance
from .rule_engine import OutputRuleEngine


DEMO_ROOT = Path(__file__).resolve().parent.parent
FIXTURES = DEMO_ROOT / "data" / "synthetic_fixtures.json"
REPORT = DEMO_ROOT / "results" / "report.json"


def load_fixtures():
    return json.loads(FIXTURES.read_text(encoding="utf-8"))


class DemoRun:
    def __init__(self, fixtures, events, temp_dir, trace_id):
        self.fixtures = fixtures
        self.demo = fixtures["demo"]
        self.events = events
        self.trace_id = trace_id
        self.graph = CapabilityGraph(fixtures["servers"])
        self.governance = Governance(self.graph, fixtures, events)
        self.rules = OutputRuleEngine(fixtures["output_rules"], events)
        self.handles = ToolResultStore(temp_dir, inline_limit=1024)

    def record(self, stage, kind, **detail):
        self.events.append(self.trace_id, stage, kind, **detail)

    def caller(self, profile, staff="STAFF-CAMPAIGN"):
        return Caller(profile, staff, self.fixtures["agent_profiles"][profile]["scoped_key"])

    def enter(self, objective, user_input, **overrides):
        self.snapshot = TaskConfigSnapshot.create(
            self.trace_id, self.fixtures["config"], {"objective": objective, **overrides}
        )
        self.window = ContextWindow(self.snapshot)
        self.user_input = user_input
        self.record("进入", "task_config_snapshot", **self.snapshot.as_dict())

    def route(self, profile, entity, state, subtask_id=None, staff_id="STAFF-CAMPAIGN"):
        subtask_id = subtask_id or profile
        target = self.demo["sku_id"] if entity == "sku" else self.demo["group_id"]
        self.record("路由", "entity_linked", entity=entity, target_id=target, batch_id=self.demo["batch_id"])
        self.record("路由", "master_dispatch", target_domain=profile, subtask_id=subtask_id)
        tools = self.graph.route(
            entity, state, profile,
            employee_permissions=self.governance.gateway.employee_grants(staff_id, "permissions"),
        )
        self.record(
            "路由", "atomic_tools_routed", entity=entity, state=state, profile=profile,
            tools=[tool.name for tool in tools],
        )
        self.window.switch_subtask(
            subtask_id, self.fixtures["agent_profiles"][profile]["contract"], tools,
            {
                "目标": self.snapshot.values["objective"], "锁定实体": target,
                "批次": self.demo["batch_id"], "演示假设": self.fixtures["assumption"],
            },
            self.user_input,
        )
        self.context_event("调工具前", "context_locked", subtask_id)
        return tools

    def context_event(self, stage, kind, change):
        current = {
            "change": change, "prefix_hash": self.window.prefix_hash,
            "prefix_rebuild_count": self.window.prefix_rebuild_count, **self.window.slots(),
        }
        self.record(stage, kind, **current)
        return current

    def read(self, caller, tool, **args):
        result = self.governance.invoke(self.trace_id, caller, tool, args)
        if result["status"] != "ok":
            raise RuntimeError(result)
        return result["value"]

    def budget_request(self, caller):
        return self.governance.invoke(
            self.trace_id, caller, "adjust_ad_budget",
            {"group_id": self.demo["group_id"], "daily_budget": self.demo["desired_daily_budget"]},
            key=f"{self.trace_id}-adjust-budget",
            loop_state={
                "config_version": self.snapshot.version, "resume_node": "adjust_ad_budget",
                "prefix_hash": self.window.prefix_hash, **self.window.slots(),
            },
        )

    def make_materials(self, sku, staff_id, *, persistent=False, negative_terms=()):
        count = self.snapshot.values["material_count"]
        compliance = self.snapshot.values["compliance_rules"]
        calls = Counter()
        assumption = self.fixtures["assumption"]

        def generate(index, issues=()):
            calls[index] += 1
            title = f"秋冬合成大衣 · 素材 {index}"
            if issues:
                title += " · 修订"
            item = {
                "title": title, "copy": f"{self.snapshot.values['tone']}呈现外套版型与面料",
                "sku_id": sku["sku_id"], "composition": sku["composition"].copy(),
            }
            if index != 2 or (issues and not persistent):
                item["compliance_labels"] = [compliance["required_label"]]
            self.record(
                "输出前", "agent_loop_output", item_index=index, fingerprint=fingerprint(item),
                targeted_issues=[issue.code for issue in issues],
            )
            return item

        initial = [generate(index) for index in range(1, count + 1)]
        before = [fingerprint(item) for item in initial]
        delivery = self.rules.intercept(
            self.trace_id, initial, generate, count=count, sku=sku, compliance=compliance,
            negative_terms=negative_terms, staff_id=staff_id,
        )
        after = [fingerprint(item) for item in delivery.materials]
        return delivery, {
            "assumption": assumption, "requested_count": count,
            "generation_calls_by_item": [calls[index] for index in range(1, count + 1)],
            "initial_fingerprints": before, "final_fingerprints": after, **delivery.as_dict(),
        }


def composite(run):
    run.enter(
        "制作大衣投放素材并提交测试广告预算调整", "制作大衣素材并调整测试广告组预算",
        material_count=run.demo["requested_material_count"],
        compliance_rules={"required_label": "希望省略标签"},
    )
    content_tools = run.route("content", "sku", "content_pending")
    content = run.caller("content")
    before = run.window.prefix_hash
    sku = run.read(content, "read_sku", sku_id=run.demo["sku_id"])
    run.window.append("叶子 Skill 说明", "大衣投放素材逐套标注成分")
    run.window.append("事实卡", sku)
    history = run.read(content, "list_material_history", sku_id=run.demo["sku_id"])
    schema = run.graph.manifests["list_material_history"].output_schema
    reference = run.handles.capture(history, schema)
    page = run.handles.read_page(reference["handle"], offset=4, limit=2)
    run.window.append("事实卡", reference)
    run.record("拿到工具返回", "tool_result_handle", tool="list_material_history", **reference)
    run.record(
        "拿到工具返回", "tool_handle_page", handle=reference["handle"], offset=4,
        returned_ids=[row["material_id"] for row in page["items"]], next_offset=page["next_offset"],
    )
    after_handle = run.context_event("拿到工具返回", "context_updated", "工具大返回句柄化")

    negative = run.demo["negative_constraint"]
    run.window.receive_turn(negative, negative_constraint=negative)
    after_anchor = run.context_event("进入", "context_updated", "同轮更新免压锚点")
    run.window.append("记忆简报", {"channel": "A", "preference": "展示时优先短句"})
    run.window.append("Agent 任务笔记", "已查商品本体及历史素材")
    after_memory = run.context_event("调工具前", "context_updated", "追加记忆简报及任务笔记")
    count_content = run.window.prefix_rebuild_count
    delivery, material_report = run.make_materials(
        sku, content.staff_id, negative_terms=(run.demo["negative_term"],)
    )
    canvas = run.governance.publish_canvas(
        run.trace_id, content, sku["sku_id"], run.demo["canvas_id"], delivery,
        key=f"{run.trace_id}-canvas",
    )

    ad_tools = run.route("advertising", "ad_group", "budget_pending")
    advertising = run.caller("advertising")
    before_budget = run.fixtures["ontology"]["ad_groups"][run.demo["group_id"]]["daily_budget"]
    suspended = run.budget_request(advertising)
    thread = suspended["thread_id"]
    self_approval = run.governance.approval.decide(thread, advertising.staff_id)
    supervisor = run.governance.approval.decide(thread, "STAFF-SUPERVISOR")
    write = run.governance.resume(thread)
    retry = run.governance.resume(thread)
    return {
        "description": "跨岗复合请求全闭环",
        "content": {
            "routed_tools": [tool.name for tool in content_tools], "prefix_hash_before": before,
            "prefix_hash_after_handle": after_handle["prefix_hash"],
            "prefix_hash_after_anchor": after_anchor["prefix_hash"],
            "prefix_hash_after_memory": after_memory["prefix_hash"],
            "prefix_rebuild_count": count_content, "anchor_slot": after_anchor["tail"][0],
            "tool_result": reference, "page": page, "output": material_report, "canvas": canvas,
        },
        "advertising": {
            "assumption": run.fixtures["assumption"],
            "routed_tools": [tool.name for tool in ad_tools],
            "prefix_rebuilds_on_switch": run.window.prefix_rebuild_count - count_content,
            "budget_before": before_budget, "budget_requested": run.demo["desired_daily_budget"],
            "suspension": suspended, "self_approval": self_approval, "supervisor": supervisor,
            "execution": write, "retry": retry,
            "actual_write_count": run.governance.mcp.write_counts.get("adjust_ad_budget", 0),
        },
    }


def inventory_frozen(run):
    run.enter("查验大衣库存并定位可用素材方案", "看一下这批大衣现在能否用于投放")
    entity, state, domain = "sku", "inventory_pending", "content"
    mounted = run.route(domain, entity, state)
    caller = run.caller(domain)
    original_hash = run.window.prefix_hash
    run.governance.mcp.external_change("batches", run.demo["batch_id"], state="inventory_frozen")
    result = run.read(caller, "check_inventory", batch_id=run.demo["batch_id"])
    expansion = run.graph.expand(
        run.graph.manifests["check_inventory"], state, result["state"], entity, caller.profile, domain, mounted,
    )
    run.record(
        "拿到工具返回", "capability_expansion", source_tool="check_inventory", target_entity=entity,
        previous_state=state, new_state=result["state"], visited=list(expansion.visited),
        added=[tool.name for tool in expansion.added], handovers=list(expansion.handovers),
    )
    run.window.append("事实卡", result)
    run.window.apply_expansion(expansion)
    run.context_event("拿到工具返回", "context_rebuilt", "库存冻结沿边补挂")
    alternative = run.read(caller, "list_alternative_batches", sku_id=run.demo["sku_id"])
    guideline = run.read(caller, "load_presale_guidelines", sku_id=run.demo["sku_id"])
    dispatches = []
    for signal in expansion.handovers:
        run.record(
            "路由", "handover_to_master", **signal, entity=entity, sku_id=run.demo["sku_id"],
            batch_id=run.demo["batch_id"],
        )
        target = signal["target_domain"]
        supply_tools = run.graph.route(entity, result["state"], target)
        dispatch = {
            "target_domain": target, "subtask_id": "supply-chain", "source_tool": signal["tool"],
            "staff_id": caller.staff_id, "sku_id": run.demo["sku_id"], "batch_id": run.demo["batch_id"],
            "status": "dispatched", "target_tool_candidates": [tool.name for tool in supply_tools],
        }
        dispatches.append(dispatch)
        run.record("路由", "master_dispatch", **dispatch)
    return {
        "description": "冻结状态沿边扩展与跨域写操作隔离",
        "returned_state": result["state"], "prefix_hash_before": original_hash,
        "prefix_hash_after": run.window.prefix_hash,
        "prefix_rebuild_count": run.window.prefix_rebuild_count,
        "initial_tools": [tool.name for tool in mounted],
        "mounted_tools": [tool.name for tool in expansion.tools],
        "added_tools": [tool.name for tool in expansion.added],
        "visited": list(expansion.visited), "handovers": list(expansion.handovers),
        "master_dispatches": dispatches,
        "alternative_batches": alternative, "presale_guidelines": guideline,
    }


def assistant_blocked(run):
    run.enter("申请测试广告预算调整", "申请调整测试广告组预算")
    caller = run.caller("advertising", "STAFF-ASSISTANT")
    tools = run.route("advertising", "ad_group", "budget_pending", staff_id=caller.staff_id)
    result = run.budget_request(caller)
    return {
        "description": "只读助理前置早拦截", "outcome": result,
        "routed_tools": [tool.name for tool in tools],
    }


def stale_approval(run):
    run.enter("申请测试广告预算调整", "申请调整测试广告组预算")
    run.route("advertising", "ad_group", "budget_pending")
    caller = run.caller("advertising")
    thread = run.budget_request(caller)["thread_id"]
    before = run.read(caller, "read_ad_group", group_id=run.demo["group_id"])
    version = run.fixtures["ontology"]["batches"][run.demo["batch_id"]]["version"]
    run.governance.mcp.external_change(
        "batches", run.demo["batch_id"], state="inventory_frozen", version=version + 1,
    )
    run.record("提交", "external_state_changed", entity="batch", change="inventory_frozen", version=version + 1)
    approval = run.governance.approval.decide(thread, "STAFF-SUPERVISOR")
    outcome = run.governance.resume(thread)
    after = run.read(caller, "read_ad_group", group_id=run.demo["group_id"])
    return {
        "approval": approval, "outcome": outcome, "assumption": run.fixtures["assumption"],
        "budget_before": before["daily_budget"], "budget_after": after["daily_budget"],
        "actual_write_count": run.governance.mcp.write_counts.get("adjust_ad_budget", 0),
    }


def persistent_output(run):
    run.enter(
        "制作大衣投放素材", "请准备大衣素材",
        material_count=run.demo["requested_material_count"],
    )
    run.route("content", "sku", "content_pending")
    caller = run.caller("content")
    sku = run.read(caller, "read_sku", sku_id=run.demo["sku_id"])
    delivery, evidence = run.make_materials(sku, caller.staff_id, persistent=True)
    canvas = run.governance.publish_canvas(
        run.trace_id, caller, sku["sku_id"], run.demo["canvas_id"], delivery,
        key=f"{run.trace_id}-canvas",
    )
    return {
        "output": evidence, "regeneration_limit": run.rules.max_regenerations,
        "manual_review_staff_id": caller.staff_id, "canvas": canvas,
    }


def report_metrics(report):
    scenarios = report["scenarios"]
    content = scenarios["composite"]["content"]
    advertising = scenarios["composite"]["advertising"]
    frozen = scenarios["inventory_frozen"]
    blocked = scenarios["assistant_blocked"]
    recovery = scenarios["fallbacks"]
    rows = (
        ("共享 MCP Server / 原子工具", f'{report["server_count"]} / {report["tool_count"]}'),
        ("场景一 · 内容域锁定工具数", len(content["routed_tools"])),
        ("场景一 · 历史素材长返回行数", content["tool_result"]["summary"]["row_count"]),
        ("场景一 · 内容域前缀重建次数", content["prefix_rebuild_count"]),
        ("场景一 · 请求素材套数（合成演示假设）", content["output"]["requested_count"]),
        ("场景一 · 各套素材生成调用次数", " / ".join(map(str, content["output"]["generation_calls_by_item"]))),
        ("场景一 · 调预算前值 → 实际回读（合成演示假设）",
         f'{advertising["budget_before"]} → {advertising["execution"]["readback"]["actual"]["daily_budget"]}'),
        ("场景一 · 调预算实际写入次数（含重试）", advertising["actual_write_count"]),
        ("场景二 · 补挂工具数 / 前缀重建次数", f'{len(frozen["added_tools"])} / {frozen["prefix_rebuild_count"]}'),
        ("场景三 · 审批挂起次数", blocked["approval_count"]),
        ("场景四 A · 恢复后预算 / 实际写入次数（预算为合成演示假设）",
         f'{recovery["approval"]["budget_after"]} / {recovery["approval"]["actual_write_count"]}'),
        ("场景四 B · 重生成轮数 / 上限",
         f'{recovery["output"]["output"]["regeneration_rounds"]} / {recovery["output"]["regeneration_limit"]}'),
    )
    return [{"metric": name, "value": str(value)} for name, value in rows]


def build_report():
    fixtures = load_fixtures()
    events = EventLog()
    traces = {}

    def run(name, scenario):
        with TemporaryDirectory(prefix="harness-demo-") as temp_dir:
            result = scenario(DemoRun(fixtures, events, Path(temp_dir), name))
        traces[name] = [event.as_dict() for event in events.replay(name)]
        return result

    complete = run("composite", composite)
    frozen = run("inventory_frozen", inventory_frozen)
    blocked = run("assistant_blocked", assistant_blocked)
    blocked["approval_count"] = sum(
        entry["kind"] == "approval_suspended" for entry in traces["assistant_blocked"]
    )
    scenarios = {
        "composite": complete, "inventory_frozen": frozen, "assistant_blocked": blocked,
        "fallbacks": {
            "description": "挂起期间前提变更与输出超上限降级",
            "approval": run("stale_approval", stale_approval),
            "output": run("persistent_output", persistent_output),
        },
    }
    report = {
        "assumption": fixtures["assumption"], "server_count": len(fixtures["servers"]),
        "tool_count": sum(map(len, fixtures["servers"].values())),
        "scenarios": scenarios, "traces": traces,
    }
    report["readme_metrics"] = report_metrics(report)
    return report


def main():
    report = build_report()
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".report-", dir=REPORT.parent) as directory:
        staged = Path(directory) / REPORT.name
        staged.write_text(
            json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8",
        )
        staged.replace(REPORT)
    scenarios = report["scenarios"]
    one = scenarios["composite"]
    content, ads = one["content"], one["advertising"]
    two = scenarios["inventory_frozen"]
    three = scenarios["assistant_blocked"]
    four = scenarios["fallbacks"]
    print(f'Harness 离线走读。{report["assumption"]}。')
    print(f'\n场景一｜{one["description"]}')
    print(f'  内容域工具 {", ".join(content["routed_tools"])}')
    print(f'  历史素材已句柄化。补充否定约束、追加记忆后前缀重建 {content["prefix_rebuild_count"]} 次。')
    print(f'  ⑥ 拦截后重生成项 {content["output"]["regenerated_indices"]}，'
          f'保留原对象 {content["output"]["retained_indices"]}，Canvas 写入 {content["canvas"]["status"]}。')
    print(f'  投放自审 {ads["self_approval"]["status"]}，主管 {ads["supervisor"]["status"]}，'
          f'预算 {ads["budget_before"]} → {ads["execution"]["readback"]["actual"]["daily_budget"]}'
          f'（实际回读，合成演示假设），'
          f'含重试实际写入 {ads["actual_write_count"]} 次。')
    print(f'\n场景二｜{two["description"]}')
    print(f'  {two["returned_state"]} 后补挂 {", ".join(two["added_tools"])}，'
          f'前缀重建 {two["prefix_rebuild_count"]} 次。')
    print(f'  {two["handovers"][0]["signal"]} → {two["handovers"][0]["target_domain"]}。')
    print(f'\n场景三｜{three["description"]}')
    print(f'  {three["outcome"]["reason"]} → {three["outcome"]["draft"]["kind"]}，'
          f'审批挂起 {three["approval_count"]} 次。')
    print("\n场景四｜挂起期间前提变更与输出超上限降级")
    print(f'  恢复强校 {four["approval"]["outcome"]["status"]}，'
          f'预算仍为 {four["approval"]["budget_after"]}（合成演示假设）。')
    print(f'  重生成 {four["output"]["output"]["regeneration_rounds"]} 轮后 '
          f'{four["output"]["output"]["status"]}，送人工处理。')
    print("\n报告与按 trace_id 回放的事件已写入 results/report.json")


if __name__ == "__main__":
    main()

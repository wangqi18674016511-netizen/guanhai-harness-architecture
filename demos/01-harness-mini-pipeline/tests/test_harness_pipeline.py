import hashlib
import json
import re
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import FrozenInstanceError
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from src import fingerprint
from src.capability_graph import CapabilityGraph
from src.context_engine import CONFIG_LAYERS, PREFIX_SLOTS, TAIL_SLOTS, ContextWindow, TaskConfigSnapshot, ToolResultStore
from src.event_log import EventLog
from src.governance import Caller, Governance
from src.rule_engine import OutputRuleEngine
from src.run_demo import DEMO_ROOT, REPORT, build_report, load_fixtures, report_metrics


class MechanismTests(unittest.TestCase):
    def setUp(self):
        self.fixtures = load_fixtures()
        self.demo = self.fixtures["demo"]
        self.events = EventLog()
        self.graph = CapabilityGraph(self.fixtures["servers"])
        self.governance = Governance(self.graph, self.fixtures, self.events)
        self.budget_args = {
            "group_id": self.demo["group_id"], "daily_budget": self.demo["desired_daily_budget"],
        }

    def caller(self, profile="advertising", staff="STAFF-CAMPAIGN", key=None):
        key = key if key is not None else self.fixtures["agent_profiles"][profile]["scoped_key"]
        return Caller(profile, staff, key)

    def approval_thread(self, trace="approval", key="budget-idempotency"):
        result = self.governance.invoke(
            trace, self.caller(), "adjust_ad_budget", self.budget_args,
            key=key, loop_state={"resume_node": "adjust_ad_budget"},
        )
        self.assertEqual(result["status"], "pending_approval")
        return result["thread_id"]

    def approved_thread(self):
        thread = self.approval_thread()
        result = self.governance.approval.decide(thread, "STAFF-SUPERVISOR")
        self.assertEqual(result["status"], "approved")
        return thread

    def test_four_layer_config_snapshot_resists_overrides_and_mutation(self):
        config = self.fixtures["config"]
        snapshot = TaskConfigSnapshot.create("task", config, {
            "tone": "当次语气", "compliance_rules": {"required_label": ""}, "ontology_facts": [],
        })
        self.assertEqual(snapshot.as_dict()["layers"], list(CONFIG_LAYERS))
        self.assertEqual(snapshot.version, config["version"])
        self.assertEqual(snapshot.values["recent_turns"], config["public"]["recent_turns"])
        self.assertEqual(snapshot.values["tone"], "当次语气")
        self.assertEqual(TaskConfigSnapshot.create("task-alt", config, {}).values["tone"],
                         config["personal"]["tone"])
        for field in ("global_redlines", "compliance_rules", "ontology_facts"):
            self.assertEqual(snapshot.values[field], config["enterprise"][field])
            self.assertIn(field, [name for _, name in snapshot.ignored_overrides])
        snapshot.values["compliance_rules"]["required_label"] = "临时值"
        config["enterprise"]["global_redlines"].clear()
        self.assertTrue(snapshot.values["global_redlines"])
        self.assertEqual(snapshot.values["compliance_rules"]["required_label"], "成分已标注")

    def test_ordered_slots_and_tail_updates_preserve_prefix_bytes(self):
        snapshot = TaskConfigSnapshot.create("task", self.fixtures["config"], {"recent_turns": 1})
        window = ContextWindow(snapshot)
        window.switch_subtask("content", {"role": "content"},
                              self.graph.route("sku", "content_pending", "content"), {"目标": "大衣"}, "首轮")
        initial = window.prefix_bytes
        window.receive_turn("当前补充限制", "不要提某竞品")
        window.receive_turn("下一轮")
        window.append("记忆简报", {"channel": "A"})
        self.assertEqual(initial, window.prefix_bytes)
        self.assertEqual(window.prefix_hash, hashlib.sha256(initial).hexdigest())
        self.assertEqual(window.prefix_rebuild_count, 0)
        self.assertEqual(tuple(name for name, _ in window.slots()["prefix"]), PREFIX_SLOTS)
        self.assertEqual(tuple(name for name, _ in window.slots()["tail"]), TAIL_SLOTS)
        tail = dict(window.slots()["tail"])
        self.assertEqual(tail["免压锚点"]["否定约束"], ["不要提某竞品"])
        self.assertEqual(tail["最近 K 轮原文"], ["当前补充限制"])
        self.assertNotIn("不要提某竞品".encode(), initial)
        with self.assertRaises(ValueError):
            window.append("全局红线", ["替代红线"])

    def test_subtask_switch_rebuilds_once_and_resets_tail(self):
        snapshot = TaskConfigSnapshot.create("task", self.fixtures["config"], {})
        window = ContextWindow(snapshot)
        window.switch_subtask("content", {"role": "content"},
                              self.graph.route("sku", "content_pending", "content"), {}, "请求")
        window.receive_turn("补充约束", "不要提某竞品")
        initial_hash = window.prefix_hash
        with self.assertRaises(ValueError):
            window.switch_subtask("content", {}, self.graph.route("sku", "content_pending", "content"), {}, "")
        window.switch_subtask("ads", {"role": "advertising"},
                              self.graph.route("ad_group", "budget_pending", "advertising"), {}, "投放")
        self.assertNotEqual(window.prefix_hash, initial_hash)
        self.assertEqual(window.prefix_rebuild_count, 1)
        self.assertEqual(dict(window.slots()["tail"])["免压锚点"]["否定约束"], [])

    def test_large_tool_result_uses_opaque_handle_and_pages(self):
        rows = [{"index": index, "title": "合成素材"} for index in range(12)]
        schema = {"type": "array"}
        with TemporaryDirectory() as directory:
            store = ToolResultStore(Path(directory), inline_limit=64)
            small = store.capture(rows[:1], schema)
            self.assertEqual(small, rows[:1])
            result = store.capture(rows, schema)
            self.assertEqual(set(result), {"summary", "schema", "sample", "handle"})
            self.assertEqual(result["summary"]["row_count"], len(rows))
            self.assertEqual(result["sample"], rows[:2])
            handle = result["handle"]
            self.assertEqual(store.capture(rows, schema)["handle"], handle)
            self.assertEqual(store.read_page(handle, 4, 2), {"items": rows[4:6], "next_offset": 6})
            self.assertEqual(store.read_page(handle, 10, 5), {"items": rows[10:], "next_offset": None})
            with self.assertRaises(KeyError):
                store.read_page("unknown", 0, 1)
            with self.assertRaises(ValueError):
                store.read_page(handle, 0, 6)

    def test_router_matches_all_three_conditions_on_atomic_tools(self):
        self.assertEqual(len(self.fixtures["servers"]), 4)
        self.assertEqual(len(self.graph.manifests), 16)
        tools = self.graph.route("sku", "content_pending", "content")
        self.assertEqual({tool.name for tool in tools}, {
            "read_sku", "list_material_history", "save_canvas", "read_canvas",
        })
        self.assertTrue(all("sku" in tool.target_entities and "content_pending" in tool.precondition_states
                            and "content" in tool.allowed_profiles for tool in tools))
        self.assertNotIn("check_inventory", [tool.name for tool in tools])
        for entity, state, profile in (
            ("ad_group", "content_pending", "content"), ("sku", "wrong_state", "content"),
            ("sku", "content_pending", "supply_chain"),
        ):
            with self.subTest(entity=entity, state=state, profile=profile), self.assertRaises(ValueError):
                self.graph.route(entity, state, profile)

    def test_state_edge_extension_applies_once_and_hands_over_foreign_write(self):
        original = self.graph.route("sku", "inventory_pending", "content")
        producer = self.graph.manifests["check_inventory"]
        expanded = self.graph.expand(
            producer, "inventory_pending", "inventory_frozen", "sku", "content", "content", original,
        )
        self.assertEqual({tool.name for tool in expanded.added}, {
            "list_alternative_batches", "load_presale_guidelines",
        })
        self.assertNotIn("allocate_stock", [tool.name for tool in expanded.tools])
        self.assertNotIn("inspect_material_format", [edge["tool"] for edge in expanded.visited])
        self.assertEqual(expanded.handovers[0]["target_domain"], "supply_chain")
        self.assertEqual(expanded.handovers[0]["signal"], "handover_to_master")
        self.assertTrue(any(
            edge["hop"] == 2 and edge["tool"] == "read_material_spec"
            and not edge["matches_current_route"] for edge in expanded.visited
        ))
        snapshot = TaskConfigSnapshot.create("task", self.fixtures["config"], {})
        window = ContextWindow(snapshot)
        window.switch_subtask("content", {"role": "content"}, original, {}, "请求")
        previous = window.prefix_hash
        for _ in range(2):
            window.apply_expansion(expanded)
        self.assertEqual(window.prefix_rebuild_count, 1)
        self.assertNotEqual(window.prefix_hash, previous)
        unchanged = self.graph.expand(
            producer, "inventory_frozen", "inventory_frozen", "sku", "content", "content", expanded.tools,
        )
        spoofed = self.graph.expand(
            producer, "inventory_pending", "presale_guidelines_loaded", "sku", "content", "content", original,
        )
        for expansion in (unchanged, spoofed):
            self.assertFalse(expansion.added)
            self.assertFalse(expansion.handovers)

    def test_read_only_employee_is_blocked_by_profile_before_risk_or_approval(self):
        result = self.governance.invoke(
            "assistant", self.caller(staff="STAFF-ASSISTANT"), "adjust_ad_budget", self.budget_args,
            key="draft",
        )
        self.assertEqual(result["draft"]["kind"], "budget_draft")
        self.assertEqual(result["path"], "downgrade")
        self.assertEqual(
            [event.kind for event in self.events.replay("assistant")], ["profile_check", "boundary_decision"],
        )
        self.assertFalse(self.governance.mcp.write_counts)

    def test_boundary_agent_five_paths(self):
        boundary = self.governance.boundary
        for reason, path in (
            ("other_domain", "dispatch"), ("confirmation_required", "escalate"),
            ("profile_missing_write", "downgrade"), ("invalid_arguments", "clarify"),
            ("gateway_scoped_key", "terminate"),
        ):
            with self.subTest(reason=reason):
                self.assertEqual(boundary.handle("boundary", "调工具前", reason)["path"], path)

    def test_gateway_denies_reads_without_all_required_grants(self):
        gateway = self.governance.gateway
        cases = (
            (self.caller(key="wrong"), "read_ad_group", {"group_id": self.demo["group_id"]}, "gateway_scoped_key"),
            (self.caller("content"), "read_ad_group", {"group_id": self.demo["group_id"]}, "gateway_whitelisted"),
            (self.caller(staff="STAFF-UNKNOWN"), "read_ad_group", {"group_id": self.demo["group_id"]}, "gateway_obo_present"),
            (self.caller("content"), "read_buyer_profile", {"buyer_id": "BUYER-DEMO"}, "gateway_scope_intersection"),
            (self.caller(staff="STAFF-OTHER-SITE"), "read_ad_group", {"group_id": self.demo["group_id"]}, "gateway_obo_site"),
        )
        for caller, tool, args, reason in cases:
            with self.subTest(reason=reason):
                self.assertEqual(gateway.call("reads", caller, tool, args)["reason"], reason)
        self.assertEqual([event.kind for event in self.events.replay("reads")],
                         ["gateway_check", "boundary_decision"] * len(cases))

    def test_gateway_blocks_direct_high_risk_and_canvas_bypass(self):
        gateway = self.governance.gateway
        self.assertEqual(gateway.call(
            "bypass", self.caller(), "adjust_ad_budget", self.budget_args, idempotency_key="key",
        )["reason"], "gateway_approval_required")
        self.assertEqual(self.governance.invoke(
            "bypass", self.caller("content"), "save_canvas",
            {"sku_id": self.demo["sku_id"], "canvas_id": self.demo["canvas_id"], "materials": []},
            key="key",
        )["reason"], "gateway_output_clearance_required")
        self.assertFalse(self.governance.mcp.write_counts)

    def test_approval_rejects_self_and_missing_supervisor_role(self):
        thread = self.approval_thread()
        gate = self.governance.approval
        self.assertEqual(gate.decide(thread, self.caller().staff_id)["reason"], "self_approval_forbidden")
        self.assertEqual(gate.decide(thread, "STAFF-ASSISTANT")["reason"], "approver_role_required")
        self.assertEqual(self.governance.resume(thread)["status"], "pending_approval")
        self.assertEqual(gate.decide(thread, "STAFF-SUPERVISOR")["status"], "approved")
        self.assertEqual(gate.decide(thread, "STAFF-SUPERVISOR")["reason"], "checkpoint_not_pending")

    def test_approval_rejection_stops_resume_and_dispatches_to_boundary(self):
        thread = self.approval_thread()
        rejection = self.governance.approval.decide(thread, "STAFF-SUPERVISOR", approved=False)
        self.assertEqual(rejection["reason"], "approval_rejected")
        self.assertEqual(self.governance.resume(thread)["status"], "rejected")
        self.assertFalse(self.governance.mcp.write_counts)

    def test_checkpoint_and_same_key_cannot_replace_authorized_arguments(self):
        thread = self.approved_thread()
        copy = self.governance.checkpointer.load(thread)
        copy["args"]["daily_budget"] += 1
        conflict = self.governance.invoke(
            "approval", self.caller(), "adjust_ad_budget", copy["args"], key="budget-idempotency",
        )
        self.assertEqual(conflict["reason"], "idempotency_payload_conflict")
        self.assertEqual(self.governance.checkpointer.load(thread)["args"], self.budget_args)

    def test_resume_reassesses_each_relevant_live_precondition(self):
        batch_id, sku_id, group_id = self.demo["batch_id"], self.demo["sku_id"], self.demo["group_id"]
        cases = (
            ("batches", batch_id, {"version": 2}, "batch_version"),
            ("batches", batch_id, {"state": "inventory_frozen"}, "batch_state"),
            ("products", sku_id, {"status": "off_sale"}, "sku_status"),
            ("ad_groups", group_id, {"status": "paused"}, "group_status"),
            ("ad_groups", group_id, {"daily_budget": self.demo["desired_daily_budget"] + 1}, "group_budget"),
        )
        for table, target, changes, field in cases:
            with self.subTest(field=field):
                self.governance = Governance(self.graph, self.fixtures, self.events)
                thread = self.approved_thread()
                self.governance.mcp.external_change(table, target, **changes)
                result = self.governance.resume(thread)
                self.assertEqual(result["status"], "reassess")
                self.assertIn(field, result["changed_fields"])
                self.assertEqual(self.governance.resume(thread), result)
                self.assertFalse(self.governance.mcp.write_counts)

    def test_write_retries_are_atomic_and_readback_uses_gateway(self):
        thread = self.approved_thread()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.governance.resume, [thread, thread]))
        self.assertEqual(sorted(result["deduplicated"] for result in results), [False, True])
        self.assertTrue(all(result["status"] == "completed" for result in results))
        self.assertEqual(self.governance.mcp.write_counts["adjust_ad_budget"], 1)
        entries = [event.as_dict() for event in self.events.replay("approval")]
        readbacks = [entry["detail"] for entry in entries
                     if entry["kind"] == "gateway_check" and entry["detail"]["purpose"] == "readback"]
        self.assertEqual([entry["tool"] for entry in readbacks], ["read_ad_group", "read_ad_group"])
        self.assertTrue(all(entry["staff_id"] == self.caller().staff_id for entry in readbacks))
        self.assertEqual(results[0]["readback"]["actual"]["daily_budget"], self.budget_args["daily_budget"])

    def test_missing_idempotency_key_blocks_write_before_approval(self):
        result = self.governance.invoke(
            "no-key", self.caller(), "adjust_ad_budget", self.budget_args, key=" ",
        )
        self.assertEqual(result["reason"], "gateway_idempotency_key_required")
        self.assertNotIn("approval_suspended", [event.kind for event in self.events.replay("no-key")])

    def test_readback_mismatch_alert_does_not_repeat_write(self):
        thread = self.approved_thread()
        self.assertEqual(self.governance.resume(thread)["status"], "completed")
        self.governance.mcp.external_change(
            "ad_groups", self.demo["group_id"], daily_budget=self.demo["desired_daily_budget"] + 1,
        )
        result = self.governance.resume(thread)
        self.assertEqual(result["status"], "readback_alert")
        self.assertTrue(result["deduplicated"])
        self.assertEqual(self.governance.mcp.write_counts["adjust_ad_budget"], 1)
        self.assertEqual(self.events.replay("approval")[-1].as_dict()["detail"]["reason"],
                         "readback_value_mismatch")

    def test_first_readback_mismatch_alerts_on_success_receipt(self):
        thread = self.approved_thread()
        platform = self.governance.mcp
        write = platform._write

        def external_override(name, args):
            receipt = write(name, args)
            platform.external_change("ad_groups", args["group_id"], daily_budget=args["daily_budget"] + 1)
            return receipt

        with patch.object(platform, "_write", side_effect=external_override):
            result = self.governance.resume(thread)
        self.assertEqual(result["status"], "readback_alert")
        self.assertEqual(result["receipt"]["daily_budget"], self.budget_args["daily_budget"])

    def test_readback_can_retry_after_post_write_interruption(self):
        thread = self.approved_thread()
        with patch.object(self.governance, "_readback", side_effect=TimeoutError):
            with self.assertRaises(TimeoutError):
                self.governance.resume(thread)
        self.assertEqual(self.governance.checkpointer.load(thread)["status"], "executed")
        retried = self.governance.resume(thread)
        self.assertEqual(retried["status"], "completed")
        self.assertTrue(retried["deduplicated"])
        self.assertEqual(self.governance.mcp.write_counts["adjust_ad_budget"], 1)

    def test_rule_engine_checks_five_dimensions_with_1_based_indices(self):
        rules = OutputRuleEngine(self.fixtures["output_rules"], self.events)
        sku = self.fixtures["ontology"]["products"][self.demo["sku_id"]]
        compliance = self.fixtures["config"]["enterprise"]["compliance_rules"]
        sample = [{"title": [], "copy": "永久保暖", "sku_id": sku["sku_id"], "composition": {"羊毛": 1}},
                  {"sku_id": sku["sku_id"], "composition": sku["composition"]}]
        errors = rules.inspect(sample, count=3, sku=sku, compliance=compliance)
        positions = {(error.code, error.item_index) for error in errors}
        self.assertTrue({
            ("OUTPUT_SCHEMA_INVALID", 1), ("REQUIRED_FIELD_MISSING", 2), ("MATERIAL_MISSING", 3),
            ("ONTOLOGY_FACT_MISMATCH", 1), ("FORBIDDEN_TERM", 1), ("COMPLIANCE_LABEL_MISSING", 1),
        } <= positions)

    def test_rule_engine_preserves_unaffected_objects_and_repairs_only_bad_item(self):
        rules = OutputRuleEngine(self.fixtures["output_rules"], self.events)
        sku = self.fixtures["ontology"]["products"][self.demo["sku_id"]]
        compliance = self.fixtures["config"]["enterprise"]["compliance_rules"]
        good = {"title": "大衣素材", "copy": "面料信息", "sku_id": sku["sku_id"],
                "composition": sku["composition"], "compliance_labels": [compliance["required_label"]]}
        second = {**good, "copy": "某竞品"}
        initial = [deepcopy(good), second, deepcopy(good)]
        initial_hashes = [fingerprint(item) for item in initial]
        rerun = []

        def regenerate(index, issues):
            rerun.append(index)
            self.assertEqual(issues[0].code, "FORBIDDEN_TERM")
            return {**good, "title": "修订素材"}

        delivery = rules.intercept(
            "rule", initial, regenerate, count=3, sku=sku, compliance=compliance, negative_terms=("某竞品",),
        )
        self.assertEqual(rerun, [2])
        self.assertEqual(delivery.status, "cleared")
        self.assertEqual(delivery.retained_indices, (1, 3))
        self.assertEqual(initial_hashes, [fingerprint(item) for item in initial])
        for index in (0, 2):
            self.assertEqual(fingerprint(delivery.materials[index]), initial_hashes[index])
        self.assertIsNone(delivery.cleared_materials("different-trace"))

    def test_stale_replayed_audit_objects_cannot_mutate_log_or_context(self):
        payload = {"private_audit_marker": ["offline"]}
        event = self.events.append("x", "进入", "example", item=payload)
        self.events.append("y", "进入", "example")
        payload["private_audit_marker"].clear()
        self.events.replay("x")[0].as_dict()["detail"]["item"].clear()
        self.assertEqual(event.as_dict()["detail"]["item"], {"private_audit_marker": ["offline"]})
        self.assertEqual(tuple(item.trace_id for item in self.events.replay("x")), ("x",))
        with self.assertRaises(FrozenInstanceError):
            event.trace_id = "y"


class DemoReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = build_report()

    def test_composite_trace_content_and_budget_governance_order(self):
        scenario = self.report["scenarios"]["composite"]
        content, advertising = scenario["content"], scenario["advertising"]
        self.assertEqual(len({content[f"prefix_hash_{key}"] for key in
                              ("before", "after_handle", "after_anchor", "after_memory")}), 1)
        self.assertEqual(content["prefix_rebuild_count"], 0)
        self.assertEqual(content["anchor_slot"][0], "免压锚点")
        self.assertEqual(content["output"]["generation_calls_by_item"], [1, 2, 1])
        self.assertEqual(content["canvas"]["status"], "completed")
        events = self.report["traces"]["composite"]
        first_hit = next(event["detail"] for event in events if event["kind"] == "output_intercepted")
        self.assertEqual(first_hit["issues"], [
            {"code": "COMPLIANCE_LABEL_MISSING", "field": "compliance_labels", "item_index": 2},
        ])
        kinds = [event["kind"] for event in events]
        self.assertLess(kinds.index("output_cleared"), kinds.index("mcp_write_receipt"))
        write = next(i for i, event in enumerate(events)
                     if event["kind"] == "mcp_write_receipt" and event["detail"]["tool"] == "adjust_ad_budget")
        gateway = events[write - 1]
        self.assertEqual(gateway["kind"], "gateway_check")
        self.assertTrue(all(gateway["detail"]["checks"].values()))
        self.assertLess(kinds.index("approval_suspended"), kinds.index("approval_decision"))
        self.assertLess(kinds.index("approval_decision"), kinds.index("approval_resume_check"))
        self.assertLess(kinds.index("approval_resume_check"), write)
        self.assertEqual(advertising["execution"]["readback"]["actual"]["daily_budget"],
                         advertising["budget_requested"])
        self.assertTrue(advertising["retry"]["deduplicated"])
        self.assertEqual(advertising["actual_write_count"], 1)
        handle = content["tool_result"]
        for event in events:
            if event["kind"] == "context_updated":
                text = json.dumps(event["detail"], ensure_ascii=False)
                self.assertNotIn(content["page"]["items"][0]["material_id"], text)
        self.assertIn(handle["handle"], json.dumps(events))

    def test_other_scenarios_record_handover_no_approval_and_bounded_fallback(self):
        scenarios = self.report["scenarios"]
        frozen = scenarios["inventory_frozen"]
        self.assertEqual(frozen["prefix_rebuild_count"], 1)
        self.assertNotIn("allocate_stock", frozen["mounted_tools"])
        self.assertEqual(frozen["handovers"][0]["tool"], "allocate_stock")
        self.assertIn("allocate_stock", frozen["master_dispatches"][0]["target_tool_candidates"])
        assistant = scenarios["assistant_blocked"]
        self.assertEqual(assistant["approval_count"], 0)
        self.assertNotIn("adjust_ad_budget", assistant["routed_tools"])
        self.assertEqual(assistant["outcome"]["draft"]["kind"], "budget_draft")
        fallback = scenarios["fallbacks"]
        self.assertEqual(fallback["approval"]["outcome"]["status"], "reassess")
        self.assertEqual(fallback["approval"]["budget_before"], fallback["approval"]["budget_after"])
        self.assertEqual(fallback["approval"]["actual_write_count"], 0)
        output = fallback["output"]
        self.assertEqual(output["output"]["status"], "downgraded_draft")
        self.assertEqual(output["output"]["regeneration_rounds"], output["regeneration_limit"])
        self.assertEqual(output["output"]["regenerated_indices"], [2] * output["regeneration_limit"])
        self.assertEqual(output["output"]["issues"][0]["item_index"], 2)
        self.assertEqual(output["canvas"]["status"], "withheld")
        self.assertIn("manual_review", [event["kind"] for event in self.report["traces"]["persistent_output"]])

    def test_trace_replay_is_isolated_and_records_every_mcp_call_after_gateway(self):
        for trace_id, events in self.report["traces"].items():
            self.assertTrue(all(event["trace_id"] == trace_id for event in events))
            self.assertEqual(events[0]["kind"], "task_config_snapshot")
            for index, event in enumerate(events):
                if event["kind"] in {"mcp_read", "mcp_write_receipt"}:
                    preceding = events[index - 1]
                    self.assertEqual(preceding["kind"], "gateway_check")
                    self.assertEqual(preceding["detail"]["tool"], event["detail"]["tool"])
                    self.assertEqual(preceding["detail"]["decision"], "allow")
                    self.assertEqual(preceding["detail"]["staff_id"], event["detail"]["obo_staff_id"])
                if event["kind"] in {"context_locked", "context_updated", "context_rebuilt"}:
                    self.assertFalse({"sequence", "trace_id", "events", "detail"} & {
                        key for key, _ in event["detail"]["prefix"] + event["detail"]["tail"]
                    })

    def test_report_is_deterministic_and_readme_metrics_match_generated_json(self):
        self.assertEqual(build_report(), self.report)
        saved = json.loads(REPORT.read_text(encoding="utf-8"))
        self.assertEqual(saved, self.report)
        self.assertEqual(saved["readme_metrics"], report_metrics(saved))
        readme = (DEMO_ROOT / "README.md").read_text(encoding="utf-8")
        metric_block = readme.split("<!-- report-metrics:start -->\n")[1].split("<!-- report-metrics:end -->")[0]
        expected = "".join(f'| {row["metric"]} | {row["value"]} |\n'
                           for row in saved["readme_metrics"])
        self.assertEqual(metric_block, "| 指标 | 运行结果 |\n| :--- | :--- |\n" + expected)


class WebStaticTests(unittest.TestCase):
    def test_web_entry_and_relative_data_paths(self):
        web = DEMO_ROOT / "web"
        html = (web / "index.html").read_text(encoding="utf-8")
        self.assertIn('href="./style.css"', html)
        self.assertIn('src="./app.js"', html)
        self.assertTrue((web / "style.css").is_file())
        script = (web / "app.js").read_text(encoding="utf-8")
        self.assertIn('fetch("../results/report.json"', script)
        self.assertIn('fetch("../data/synthetic_fixtures.json"', script)
        self.assertIn('id="report-file"', html)

    def test_web_assets_have_no_external_references_or_sensitive_text(self):
        # Keep the blocked names out of the demo sources as well as the UI.
        restricted = [bytes.fromhex(value).decode("utf-8") for value in (
            "e799bee5b79d", "e8bf85e99bb7", "e7ab8be6b5b7", "e885bee8aeaf",
            "e4ba91e99b80", "e78e8be790aa", "4d656d30", "4c65747461", "5a6570",
            "4772617068697469", "416e7468726f706963",
        )]
        banned = re.compile("|".join(map(re.escape, restricted)), re.IGNORECASE)
        for name in ("index.html", "style.css", "app.js"):
            with self.subTest(asset=name):
                text = (DEMO_ROOT / "web" / name).read_text(encoding="utf-8")
                self.assertNotRegex(text, r"(?i)https?://|//[\w-]+\.[\w.-]+")
                self.assertNotRegex(text, banned)
                self.assertNotRegex(text, r"\b1[3-9]\d{9}\b")
                self.assertNotRegex(text, r"(?i)<" r"br")


if __name__ == "__main__":
    unittest.main()

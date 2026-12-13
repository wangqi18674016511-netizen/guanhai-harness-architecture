"""Profile, Approval Gate and the only transport to the simulated MCP servers."""

import json
from copy import deepcopy
from dataclasses import asdict, dataclass
from threading import RLock
from types import MappingProxyType

from . import fingerprint, json_bytes


@dataclass(frozen=True)
class Caller:
    profile: str
    staff_id: str
    scoped_key: str


@dataclass(frozen=True)
class AgentScope:
    scoped_key: str
    whitelist: frozenset
    permissions: frozenset
    approval_role: str


class BoundaryAgent:
    _paths = {
        "profile_missing_write": "downgrade",
        "other_domain": "dispatch",
        "confirmation_required": "escalate",
        "gateway_approval_required": "escalate",
        "invalid_arguments": "clarify",
        "unknown_target": "clarify",
    }

    def __init__(self, events):
        self.events = events

    def handle(self, trace_id, stage, reason, draft=None, target_domain=None):
        path = self._paths.get(reason, "terminate")
        result = {"status": "blocked", "path": path, "reason": reason}
        if path == "downgrade":
            result["draft"] = deepcopy(draft) if draft is not None else {"kind": "read_only"}
        if path == "dispatch":
            result["target_domain"] = target_domain
        self.events.append(trace_id, stage, "boundary_decision", **result)
        return result


class Checkpointer:
    """Task execution state, indexed by thread ID and isolated from audit replay."""

    def __init__(self):
        self._threads = {}

    def save(self, thread_id, state):
        self._threads[thread_id] = json_bytes(state)

    def load(self, thread_id):
        return json.loads(self._threads[thread_id])


class SimulatedMCP:
    def __init__(self, fixtures):
        self.lock = RLock()
        self.data = deepcopy(fixtures["ontology"])
        self.data["canvases"] = {}
        self.assumption = fixtures["assumption"]
        self.write_counts = {}
        self.ledger = {}
        template = fixtures["demo"]["history_template"]
        self.history = [
            {
                "material_id": f"HIST-DEMO-{index + 1:03d}",
                "title": f"{template['title']} {index + 1:03d}",
                "format": template["formats"][index % len(template["formats"])],
                "sku_id": fixtures["demo"]["sku_id"],
            }
            for index in range(template["row_count"])
        ]

    def site_for(self, args):
        if "sku_id" in args and "canvas_id" in args:
            canvas = self.data["canvases"].get(args["canvas_id"])
            if canvas is not None and canvas["sku_id"] != args["sku_id"]:
                return None
        for field, table in (
            ("group_id", "ad_groups"), ("batch_id", "batches"), ("sku_id", "products"),
            ("canvas_id", "canvases"), ("buyer_id", "buyers"), ("material_id", "materials"),
        ):
            if field not in args:
                continue
            record = self.data[table].get(args[field])
            if record is None:
                return None
            if table == "batches":
                return self.data["products"][record["sku_id"]]["site"]
            return record["site"]
        return None

    def external_change(self, table, record_id, **fields):
        with self.lock:
            self.data[table][record_id].update(deepcopy(fields))

    def _read(self, name, args):
        direct = {
            "read_sku": ("products", "sku_id"),
            "check_inventory": ("batches", "batch_id"),
            "read_canvas": ("canvases", "canvas_id"),
            "read_buyer_profile": ("buyers", "buyer_id"),
            "inspect_material_format": ("materials", "material_id"),
            "read_ad_group": ("ad_groups", "group_id"),
            "read_ad_delivery": ("ad_groups", "group_id"),
        }
        if name in direct:
            table, field = direct[name]
            return deepcopy(self.data[table][args[field]])
        if name == "list_material_history":
            return [deepcopy(row) for row in self.history if row["sku_id"] == args["sku_id"]]
        if name == "list_alternative_batches":
            return [
                deepcopy(batch) for batch in self.data["batches"].values()
                if batch["sku_id"] == args["sku_id"] and batch["state"] == "inventory_available"
            ]
        return {
            "load_presale_guidelines": {"guidelines": "预售素材须注明发货条件"},
            "read_material_spec": {"format": "平面图"},
            "read_canvas_template": {"layout": "按素材套装分组"},
            "read_platform_policy": {"review": "预算调整需独立主管审批"},
        }[name]

    def _write(self, name, args):
        if name == "adjust_ad_budget":
            record = self.data["ad_groups"][args["group_id"]]
            record["daily_budget"] = args["daily_budget"]
        elif name == "allocate_stock":
            record = self.data["batches"][args["batch_id"]]
            record["state"] = "stock_allocated"
            record["version"] += 1
        elif name == "save_canvas":
            record = {**deepcopy(args), "site": self.site_for(args), "assumption": self.assumption}
            self.data["canvases"][args["canvas_id"]] = record
        else:
            raise ValueError(f"Unregistered write handler: {name}")
        self.write_counts[name] = self.write_counts.get(name, 0) + 1
        return deepcopy(record)

    def _execute(self, manifest, args, *, caller, idempotency_key, replay_only):
        name = manifest.name
        if manifest.risk_level == "read_draft":
            return {"status": "ok", "value": self._read(name, args), "obo_staff_id": caller.staff_id}
        ledger_key = (caller.profile, caller.staff_id, name, idempotency_key)
        args_hash = fingerprint(args)
        previous = self.ledger.get(ledger_key)
        if previous is not None and previous[0] != args_hash:
            return {"status": "blocked", "reason": "idempotency_payload_conflict"}
        if previous is None:
            if replay_only:
                return {"status": "blocked", "reason": "idempotency_receipt_missing"}
            result = self._write(name, args)
            self.ledger[ledger_key] = (args_hash, deepcopy(result))
        else:
            result = deepcopy(previous[1])
        return {
            "status": "ok", "value": result, "deduplicated": previous is not None,
            "obo_staff_id": caller.staff_id,
        }


# Internal permits are issued by the Harness after the corresponding gate.
_APPROVAL_PERMIT = object()
_DELIVERY_PERMIT = object()


class PermissionGateway:
    def __init__(self, graph, fixtures, mcp, events, boundary):
        self.graph = graph
        self.mcp = mcp
        self.events = events
        self.boundary = boundary
        self.profiles = MappingProxyType({
            name: AgentScope(
                profile["scoped_key"], frozenset(profile["whitelist"]),
                frozenset(profile["scope"]), profile["approval_role"],
            )
            for name, profile in fixtures["agent_profiles"].items()
        })
        self.employees = deepcopy(fixtures["employees"])
        self.obo_roles = deepcopy(fixtures["obo_roles"])

    def employee_grants(self, staff_id, field):
        roles = self.employees.get(staff_id, {}).get("roles", ())
        return {grant for role in roles for grant in self.obo_roles[role].get(field, ())}

    @staticmethod
    def valid_arguments(manifest, args):
        schema = manifest.input_schema
        types = {"string": str, "integer": int, "array": list}
        if not set(schema["required"]) <= args.keys() <= schema["properties"].keys():
            return False
        if any(type(value) is not types[schema["properties"][key]["type"]]
               for key, value in args.items()):
            return False
        return manifest.name != "adjust_ad_budget" or args["daily_budget"] >= 0

    def call(self, trace_id, caller, name, args, *, idempotency_key=None, permit=None,
             purpose="agent_call", replay_only=False):
        with self.mcp.lock:
            return self._call(
                trace_id, caller, name, args, idempotency_key, permit, purpose, replay_only
            )

    def _call(self, trace_id, caller, name, args, idempotency_key, permit, purpose, replay_only):
        profile = self.profiles.get(caller.profile)
        manifest = self.graph.manifests.get(name)
        employee = self.employees.get(caller.staff_id, {})
        obo_permissions = self.employee_grants(caller.staff_id, "permissions")
        effective = profile.permissions & obo_permissions if profile else frozenset()
        checks = {
            "scoped_key": profile is not None and caller.scoped_key == profile.scoped_key,
            "whitelisted": profile is not None and manifest is not None and name in profile.whitelist,
            "obo_present": bool(employee),
            "scope_intersection": manifest is not None and manifest.permission in effective,
        }
        reason = next((f"gateway_{key}" for key, passed in checks.items() if not passed), None)
        site = None
        if reason is None:
            if not self.valid_arguments(manifest, args):
                reason = "invalid_arguments"
            else:
                site = self.mcp.site_for(args)
                if site is None:
                    reason = "unknown_target"
                elif site not in employee["sites"]:
                    reason = "gateway_obo_site"
                elif manifest.risk_level == "high_risk" and permit is not _APPROVAL_PERMIT:
                    reason = "gateway_approval_required"
                elif name == "save_canvas" and permit is not _DELIVERY_PERMIT:
                    reason = "gateway_output_clearance_required"
                elif manifest.risk_level != "read_draft" and (
                    not isinstance(idempotency_key, str) or not idempotency_key.strip()
                ):
                    reason = "gateway_idempotency_key_required"
        stage = "提交" if manifest and manifest.risk_level != "read_draft" else "调工具前"
        self.events.append(
            trace_id, stage, "gateway_check", tool=name, profile=caller.profile, staff_id=caller.staff_id,
            args=args, site=site, checks=checks, effective_permissions=sorted(effective), purpose=purpose,
            decision="deny" if reason else "allow", reason=reason,
        )
        if reason:
            return self.boundary.handle(trace_id, stage, reason)

        response = self.mcp._execute(
            manifest, args, caller=caller, idempotency_key=idempotency_key, replay_only=replay_only,
        )
        if response["status"] != "ok":
            return self.boundary.handle(trace_id, stage, response["reason"])
        result = response["value"]
        if manifest.risk_level == "read_draft":
            detail = {"row_count": len(result)} if isinstance(result, list) else {"result": result}
            self.events.append(
                trace_id, "拿到工具返回", "mcp_read", tool=name, server=manifest.server,
                obo_staff_id=response["obo_staff_id"], **detail,
            )
        else:
            self.events.append(
                trace_id, "提交", "mcp_write_receipt", tool=name, server=manifest.server,
                obo_staff_id=response["obo_staff_id"], idempotency_key=idempotency_key,
                deduplicated=response["deduplicated"], receipt=result,
            )
        return response


class ApprovalGate:
    def __init__(self, checkpointer, gateway, events, invoke):
        self.checkpointer = checkpointer
        self.gateway = gateway
        self.events = events
        self.invoke = invoke

    def _facts(self, trace_id, caller, tool, args, purpose):
        facts = {}
        if tool == "adjust_ad_budget":
            read = self.invoke(trace_id, caller, "read_ad_group", {
                "group_id": args["group_id"],
            }, purpose=purpose)
            if read["status"] != "ok":
                return None, read
            group = read["value"]
            batch_id = group["batch_id"]
            facts = {
                "group_id": group["group_id"], "group_status": group["status"],
                "group_budget": group["daily_budget"], "group_site": group["site"],
                "group_sku_id": group["sku_id"],
            }
        else:
            batch_id = args["batch_id"]
        read = self.invoke(
            trace_id, caller, "check_inventory", {"batch_id": batch_id}, purpose=purpose
        )
        if read["status"] != "ok":
            return None, read
        batch = read["value"]
        read = self.invoke(
            trace_id, caller, "read_sku", {"sku_id": batch["sku_id"]}, purpose=purpose
        )
        if read["status"] != "ok":
            return None, read
        product = read["value"]
        return {
            **facts, "batch_id": batch_id, "batch_sku_id": batch["sku_id"],
            "batch_version": batch["version"], "batch_state": batch["state"],
            "sku_status": product["status"], "sku_site": product["site"],
        }, None

    def suspend(self, trace_id, caller, tool, args, key, loop_state):
        thread_id = f"{trace_id}:{caller.profile}:{key}"
        try:
            existing = self.checkpointer.load(thread_id)
        except KeyError:
            existing = None
        if existing is not None:
            same_request = (
                existing["args"] == args and existing["caller"] == asdict(caller)
                and existing["tool"] == tool
            )
            if not same_request:
                return self.gateway.boundary.handle(trace_id, "调工具前", "idempotency_payload_conflict")
            return {"status": existing["status"], "thread_id": thread_id}
        facts, blocked = self._facts(trace_id, caller, tool, args, "approval_snapshot")
        if blocked:
            return blocked
        state = {
            "status": "pending_approval", "trace_id": trace_id, "caller": asdict(caller),
            "tool": tool, "args": args, "idempotency_key": key, "loop_state": loop_state,
            "approval_facts": facts, "target_site": facts["sku_site"],
        }
        self.checkpointer.save(thread_id, state)
        self.events.append(
            trace_id, "调工具前", "approval_suspended", thread_id=thread_id, tool=tool,
            initiator_id=caller.staff_id, args=args, loop_state=loop_state,
            approval_facts=state["approval_facts"],
        )
        return {"status": state["status"], "thread_id": thread_id}

    def decide(self, thread_id, approver_id, approved=True):
        with self.gateway.mcp.lock:
            state = self.checkpointer.load(thread_id)
            caller = state["caller"]
            role = self.gateway.profiles[caller["profile"]].approval_role
            employee = self.gateway.employees.get(approver_id, {})
            if state["status"] != "pending_approval":
                reason = "checkpoint_not_pending"
            elif approver_id == caller["staff_id"]:
                reason = "self_approval_forbidden"
            elif role not in self.gateway.employee_grants(approver_id, "approval_roles"):
                reason = "approver_role_required"
            elif state["target_site"] not in employee.get("sites", ()):
                reason = "approver_site_required"
            else:
                reason = None
                state["status"] = "approved" if approved else "rejected"
                state["approver_id"] = approver_id
                self.checkpointer.save(thread_id, state)
            decision = "denied" if reason else state["status"]
            self.events.append(
                state["trace_id"], "提交", "approval_decision", thread_id=thread_id,
                approver_id=approver_id, decision=decision, reason=reason,
            )
            if decision == "rejected":
                return self.gateway.boundary.handle(state["trace_id"], "提交", "approval_rejected")
            return {"status": decision, "reason": reason}

    def validate_resume(self, thread_id, state):
        before = state["approval_facts"]
        latest, blocked = self._facts(
            state["trace_id"], Caller(**state["caller"]), state["tool"], state["args"], "approval_resume"
        )
        latest = latest or {}
        changed = sorted(field for field in before if before[field] != latest.get(field))
        invalid = []
        if blocked:
            invalid.append(blocked["reason"])
        if latest.get("sku_status") != "on_sale":
            invalid.append("sku_not_on_sale")
        if state["tool"] == "adjust_ad_budget":
            if latest.get("batch_state") != "inventory_available":
                invalid.append("batch_unavailable")
            if latest.get("group_status") != "active":
                invalid.append("ad_group_inactive")
            if (latest.get("group_sku_id") != latest.get("batch_sku_id")
                    or latest.get("group_site") != latest.get("sku_site")):
                invalid.append("ad_group_target_mismatch")
        elif latest.get("batch_state") != "inventory_frozen":
            invalid.append("batch_not_frozen")
        result = {
            "status": "reassess" if changed or invalid else "validated",
            "changed_fields": changed, "invalid_conditions": invalid,
        }
        self.events.append(
            state["trace_id"], "提交", "approval_resume_check", thread_id=thread_id,
            before=before, latest=latest, **result,
        )
        return result


class Governance:
    def __init__(self, graph, fixtures, events):
        self.events = events
        self.boundary = BoundaryAgent(events)
        self.mcp = SimulatedMCP(fixtures)
        self.gateway = PermissionGateway(graph, fixtures, self.mcp, events, self.boundary)
        self.checkpointer = Checkpointer()
        self.approval = ApprovalGate(self.checkpointer, self.gateway, events, self.invoke)

    def _profile_check(self, trace_id, caller, tool, args):
        manifest = self.gateway.graph.manifests.get(tool)
        reason = None
        if manifest is None:
            reason = "unknown_tool"
        elif caller.profile not in manifest.allowed_profiles:
            reason = "other_domain" if caller.profile != manifest.domain else "profile_role_forbidden"
        elif manifest.risk_level != "read_draft" and (
            manifest.permission not in self.gateway.profiles[caller.profile].permissions
            or manifest.permission not in self.gateway.employee_grants(caller.staff_id, "permissions")
        ):
            reason = "profile_missing_write"
        self.events.append(
            trace_id, "调工具前", "profile_check", tool=tool, staff_id=caller.staff_id,
            profile=caller.profile, decision="deny" if reason else "allow", reason=reason,
        )
        if reason:
            draft = None
            if tool == "adjust_ad_budget" and reason == "profile_missing_write":
                draft = {"kind": "budget_draft", "request": args, "assumption": self.mcp.assumption}
            target_domain = manifest.domain if reason == "other_domain" else None
            return self.boundary.handle(
                trace_id, "调工具前", reason, draft=draft, target_domain=target_domain,
            )
        return None

    def invoke(self, trace_id, caller, tool, args, *, key=None, loop_state=None, purpose="agent_call"):
        blocked = self._profile_check(trace_id, caller, tool, args)
        if blocked:
            return blocked
        manifest = self.gateway.graph.manifests[tool]
        self.events.append(trace_id, "调工具前", "risk_classified", tool=tool, level=manifest.risk_level)
        if manifest.risk_level == "read_draft":
            return self.gateway.call(trace_id, caller, tool, args, purpose=purpose)
        if not self.gateway.valid_arguments(manifest, args):
            return self.boundary.handle(trace_id, "调工具前", "invalid_arguments")
        if not isinstance(key, str) or not key.strip():
            return self.boundary.handle(trace_id, "调工具前", "gateway_idempotency_key_required")
        if manifest.risk_level == "high_risk":
            with self.mcp.lock:
                return self.approval.suspend(trace_id, caller, tool, args, key, loop_state or {})
        # Canvas writes accept only a cleared delivery through publish_canvas.
        return self.gateway.call(trace_id, caller, tool, args, idempotency_key=key)

    def resume(self, thread_id):
        with self.mcp.lock:
            state = self.checkpointer.load(thread_id)
            trace_id = state["trace_id"]
            if state["status"] == "approved":
                validation = self.approval.validate_resume(thread_id, state)
                if validation["status"] == "reassess":
                    self.checkpointer.save(thread_id, {**state, "status": "reassess", "result": validation})
                    return validation
            elif state["status"] != "executed":
                return state.get("result", {"status": state["status"]})
            caller = Caller(**state["caller"])
            tool, args = state["tool"], state["args"]
            write = self.gateway.call(
                trace_id, caller, tool, args, idempotency_key=state["idempotency_key"],
                permit=_APPROVAL_PERMIT,
                replay_only=state["status"] == "executed",
            )
            if write["status"] != "ok":
                return write
            self.checkpointer.save(thread_id, {**state, "status": "executed"})
            return self._readback(trace_id, caller, tool, args, write)

    def publish_canvas(self, trace_id, caller, sku_id, canvas_id, delivery, *, key):
        materials = delivery.cleared_materials(trace_id)
        if materials is None or any(material["sku_id"] != sku_id for material in materials):
            result = {"status": "withheld", "reason": "output_not_cleared"}
            self.events.append(trace_id, "提交", "canvas_withheld", **result)
            return result
        args = {"sku_id": sku_id, "canvas_id": canvas_id, "materials": materials}
        blocked = self._profile_check(trace_id, caller, "save_canvas", args)
        if blocked:
            return blocked
        self.events.append(
            trace_id, "调工具前", "risk_classified", tool="save_canvas", level="reversible_write",
        )
        with self.mcp.lock:
            write = self.gateway.call(
                trace_id, caller, "save_canvas", args, idempotency_key=key, permit=_DELIVERY_PERMIT,
            )
            if write["status"] != "ok":
                return write
            return self._readback(trace_id, caller, "save_canvas", args, write)

    def _readback(self, trace_id, caller, tool, args, write):
        if tool == "adjust_ad_budget":
            read_tool, read_args = "read_ad_group", {"group_id": args["group_id"]}
            expected = {"daily_budget": args["daily_budget"]}
        elif tool == "save_canvas":
            read_tool, read_args = "read_canvas", {"canvas_id": args["canvas_id"]}
            expected = {"sku_id": args["sku_id"], "materials": args["materials"]}
        else:
            read_tool, read_args = "check_inventory", {"batch_id": args["batch_id"]}
            expected = {"state": "stock_allocated", "version": write["value"]["version"]}
        read = self.invoke(trace_id, caller, read_tool, read_args, purpose="readback")
        actual = read.get("value", {})
        observed = {field: actual.get(field) for field in expected}
        matches = read["status"] == "ok" and fingerprint(observed) == fingerprint(expected)
        result = {
            "status": "completed" if matches else "readback_alert", "receipt": write["value"],
            "deduplicated": write["deduplicated"], "readback": {"expected": expected, "actual": actual},
        }
        self.events.append(
            trace_id, "提交", "readback_match" if matches else "readback_alert",
            tool=read_tool, write_tool=tool, expected=expected, actual=actual,
            reason=None if matches else read.get("reason", "readback_value_mismatch"),
        )
        return result

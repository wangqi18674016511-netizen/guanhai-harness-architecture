"""Task configuration snapshots and the ordered context window."""

import hashlib
import json
from copy import deepcopy
from dataclasses import dataclass
from itertools import islice

from . import fingerprint, json_bytes


CONFIG_LAYERS = ("企业底座", "公共策略", "个人偏好", "当次输入")
PREFIX_SLOTS = ("全局红线", "Agent Profile 契约", "原子工具 Schema")
TAIL_SLOTS = (
    "免压锚点", "条目式摘要", "Agent 任务笔记", "叶子 Skill 说明",
    "记忆简报", "事实卡", "最近 K 轮原文", "当次输入",
)


def _overlay(values, updates):
    for name, value in updates.items():
        if isinstance(value, dict) and isinstance(values.get(name), dict):
            _overlay(values[name], value)
        else:
            values[name] = deepcopy(value)


@dataclass(frozen=True)
class TaskConfigSnapshot:
    task_id: str
    version: str
    ignored_overrides: tuple
    _payload: bytes

    @classmethod
    def create(cls, task_id, config, once):
        base = config["enterprise"]
        locked = {"global_redlines", "compliance_rules", *config["locked_fields"]}
        allowed = set(config["overridable_fields"]) - locked
        values = deepcopy(base)
        ignored = []
        for layer, updates in zip(
            CONFIG_LAYERS[1:], (config["public"], config["personal"], once)
        ):
            ignored.extend((layer, name) for name in sorted(updates.keys() - allowed))
            _overlay(values, {name: updates[name] for name in updates.keys() & allowed})
        return cls(task_id, config["version"], tuple(ignored), json_bytes(values))

    @property
    def values(self):
        return json.loads(self._payload)

    def as_dict(self):
        return {
            "task_id": self.task_id,
            "version": self.version,
            "layers": list(CONFIG_LAYERS),
            "values": self.values,
            "ignored_overrides": [
                {"layer": layer, "field": field} for layer, field in self.ignored_overrides
            ],
        }


class ContextWindow:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self._prefix = b""
        self._rebuilds = 0
        self._subtask_id = None
        self._tail = {}

    def switch_subtask(self, subtask_id, profile_contract, tools, anchors, user_input):
        if subtask_id == self._subtask_id:
            raise ValueError("A subtask switch requires a different subtask ID")
        config = self.snapshot.values
        self._lock_prefix(
            {"红线": config["global_redlines"], "合规规则": config["compliance_rules"]},
            profile_contract, tools,
        )
        self._subtask_id = subtask_id
        self._tail = dict.fromkeys(TAIL_SLOTS)
        for slot in TAIL_SLOTS[1:-1]:
            self._tail[slot] = []
        self._tail["免压锚点"] = {**deepcopy(anchors), "否定约束": []}
        self._tail["当次输入"] = user_input

    def _lock_prefix(self, redlines, contract, tools):
        declarations = [tool.declaration for tool in tools]
        if not 2 <= len(declarations) <= 4:
            raise ValueError("The locked prefix requires 2–4 atomic tools")
        prefix = json_bytes(list(zip(PREFIX_SLOTS, (redlines, contract, declarations))))
        if self._prefix:
            self._rebuilds += 1
        self._prefix = prefix

    def apply_expansion(self, expansion):
        if expansion.added:
            redlines, contract, declarations = [value for _, value in json.loads(self._prefix)]
            if declarations != [tool.declaration for tool in expansion.tools]:
                self._lock_prefix(redlines, contract, expansion.tools)

    @property
    def prefix_bytes(self):
        return self._prefix

    @property
    def prefix_hash(self):
        return hashlib.sha256(self.prefix_bytes).hexdigest()

    @property
    def prefix_rebuild_count(self):
        return self._rebuilds

    def append(self, slot, value):
        if slot not in TAIL_SLOTS[1:-2]:
            raise ValueError("Use the dedicated turn or anchor update for this slot")
        self._tail[slot].append(deepcopy(value))

    def receive_turn(self, user_input, negative_constraint=None):
        recent = self._tail["最近 K 轮原文"]
        recent.append(self._tail["当次输入"])
        keep = self.snapshot.values["recent_turns"]
        self._tail["最近 K 轮原文"] = recent[-keep:] if keep else []
        self._tail["当次输入"] = user_input
        if negative_constraint:
            self._tail["免压锚点"]["否定约束"].append(negative_constraint)

    def slots(self):
        return {
            "prefix": json.loads(self._prefix),
            "tail": [[slot, deepcopy(self._tail[slot])] for slot in TAIL_SLOTS],
        }


class ToolResultStore:
    """Task-local temporary files addressed by an opaque, content-based handle."""

    def __init__(self, directory, inline_limit):
        self._directory = directory
        self._inline_limit = inline_limit
        self._files = {}

    def capture(self, rows, schema):
        payload = json_bytes(rows)
        if len(payload) <= self._inline_limit:
            return deepcopy(rows)
        handle = "material:" + fingerprint(rows)
        path = self._directory / handle.split(":", 1)[1]
        if handle not in self._files:
            with path.open("wb") as stream:
                for row in rows:
                    stream.write(json_bytes(row) + b"\n")
            self._files[handle] = path, len(rows)
        return {
            "summary": {"row_count": len(rows)},
            "schema": deepcopy(schema),
            "sample": deepcopy(rows[:2]),
            "handle": handle,
        }

    def read_page(self, handle, offset, limit):
        if offset < 0 or not 1 <= limit <= 5:
            raise ValueError("Invalid tool result page")
        path, row_count = self._files[handle]
        end = offset + limit
        with path.open("rb") as stream:
            items = [json.loads(row) for row in islice(stream, offset, end)]
        return {"items": items, "next_offset": end if end < row_count else None}

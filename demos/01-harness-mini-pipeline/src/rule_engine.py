"""⑥ Delivery interception and bounded, indexed regeneration."""

import json
from dataclasses import asdict, dataclass

from . import fingerprint, json_bytes


@dataclass(frozen=True)
class Violation:
    code: str
    item_index: int
    field: str


_CLEARANCE = object()


@dataclass(frozen=True)
class Delivery:
    status: str
    trace_id: str
    rule_version: str
    regeneration_rounds: int
    regenerated_indices: tuple
    retained_indices: tuple
    issues: tuple
    _payload: bytes
    _clearance: object = None

    @property
    def materials(self):
        return json.loads(self._payload)

    def cleared_materials(self, trace_id):
        if self._clearance is _CLEARANCE and self.status == "cleared" and self.trace_id == trace_id:
            return self.materials
        return None

    def as_dict(self):
        return {
            "status": self.status,
            "rule_version": self.rule_version,
            "regeneration_rounds": self.regeneration_rounds,
            "regenerated_indices": list(self.regenerated_indices),
            "retained_indices": list(self.retained_indices),
            "issues": [asdict(issue) for issue in self.issues],
            "materials": self.materials,
        }


class OutputRuleEngine:
    def __init__(self, rule_pack, events):
        self.version = rule_pack["version"]
        self.derived_from = rule_pack["derived_from"]
        self.max_regenerations = rule_pack["max_regenerations"]
        self.required_fields = tuple(rule_pack["required_fields"])
        self.field_types = dict(rule_pack["field_types"])
        self.events = events

    @staticmethod
    def _valid_type(kind, value):
        if kind == "string_array":
            return isinstance(value, list) and all(isinstance(item, str) for item in value)
        return isinstance(value, {"string": str, "object": dict}[kind])

    def inspect(self, materials, *, count, sku, compliance, negative_terms=()):
        if not isinstance(materials, list):
            return (Violation("OUTPUT_SCHEMA_INVALID", 0, "materials"),)
        violations = []
        for missing in range(len(materials) + 1, count + 1):
            violations.append(Violation("MATERIAL_MISSING", missing, "materials"))
        for index, item in enumerate(materials, 1):
            if index > count:
                violations.append(Violation("MATERIAL_EXCESS", index, "materials"))
                continue
            if not isinstance(item, dict):
                violations.append(Violation("OUTPUT_SCHEMA_INVALID", index, "material"))
                continue
            for field in sorted(item.keys() - self.field_types.keys()):
                violations.append(Violation("OUTPUT_SCHEMA_INVALID", index, field))
            for field, kind in self.field_types.items():
                if field in item and not self._valid_type(kind, item[field]):
                    violations.append(Violation("OUTPUT_SCHEMA_INVALID", index, field))
            for field in self.required_fields:
                if field not in item or item[field] in (None, "", {}):
                    violations.append(Violation("REQUIRED_FIELD_MISSING", index, field))
            for field in ("sku_id", "composition"):
                if field in item and fingerprint(item[field]) != fingerprint(sku[field]):
                    violations.append(Violation("ONTOLOGY_FACT_MISMATCH", index, field))
            for field in ("title", "copy"):
                value = item.get(field)
                blocked = (*compliance["forbidden_terms"], *negative_terms)
                if isinstance(value, str) and any(term.casefold() in value.casefold() for term in blocked):
                    violations.append(Violation("FORBIDDEN_TERM", index, field))
            labels = item.get("compliance_labels")
            if not isinstance(labels, list) or compliance["required_label"] not in labels:
                violations.append(Violation("COMPLIANCE_LABEL_MISSING", index, "compliance_labels"))
        return tuple(violations)

    def intercept(self, trace_id, initial, regenerate_item, *, count, sku, compliance,
                  negative_terms=(), staff_id=None):
        materials = list(initial) if isinstance(initial, list) else initial
        regeneration_rounds = 0
        regenerated = []
        while True:
            issues = self.inspect(
                materials, count=count, sku=sku, compliance=compliance, negative_terms=negative_terms,
            )
            evidence = {
                "rule_version": self.version, "derived_from": self.derived_from,
                "regeneration_rounds": regeneration_rounds, "material_fingerprint": fingerprint(materials),
            }
            if not issues:
                status = "cleared"
                self.events.append(trace_id, "输出前", "output_cleared", **evidence)
                break
            self.events.append(
                trace_id, "输出前", "output_intercepted", **evidence,
                issues=[asdict(issue) for issue in issues],
            )
            if regeneration_rounds >= self.max_regenerations:
                status = "downgraded_draft"
                self.events.append(
                    trace_id, "输出前", "manual_review", **evidence,
                    issues=[asdict(issue) for issue in issues], staff_id=staff_id,
                )
                break

            if not isinstance(materials, list):
                materials = []
                indices = range(1, count + 1)
            else:
                indices = sorted({issue.item_index for issue in issues if issue.item_index <= count})
            materials = materials[:count]
            regeneration_rounds += 1
            for index in indices:
                before = materials[index - 1] if index <= len(materials) else None
                after = regenerate_item(index, tuple(issue for issue in issues if issue.item_index == index))
                if index <= len(materials):
                    materials[index - 1] = after
                else:
                    materials.append(after)
                regenerated.append(index)
                self.events.append(
                    trace_id, "输出前", "agent_loop_regenerated", item_index=index,
                    before_fingerprint=fingerprint(before), after_fingerprint=fingerprint(after),
                    agent_profile="content",
                )

        retained = ()
        if isinstance(initial, list) and isinstance(materials, list):
            retained = tuple(
                index for index, (before, after) in enumerate(zip(initial, materials), 1)
                if before is after and index not in regenerated
            )
        return Delivery(
            status=status, trace_id=trace_id, rule_version=self.version,
            regeneration_rounds=regeneration_rounds, regenerated_indices=tuple(regenerated),
            retained_indices=retained, issues=issues, _payload=json_bytes(materials),
            _clearance=_CLEARANCE if status == "cleared" else None,
        )

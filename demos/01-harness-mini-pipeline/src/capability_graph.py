"""Atomic tool manifests and state-edge traversal."""

from collections import defaultdict, deque
from copy import deepcopy
from dataclasses import dataclass


@dataclass(frozen=True)
class Manifest:
    name: str
    server: str
    domain: str
    target_entities: tuple
    precondition_states: tuple
    output_states: tuple
    allowed_profiles: tuple
    risk_level: str
    permission: str
    input_schema: dict
    output_schema: dict

    @property
    def declaration(self):
        return {
            "name": self.name,
            "input_schema": deepcopy(self.input_schema),
            "output_schema": deepcopy(self.output_schema),
        }


@dataclass(frozen=True)
class Expansion:
    tools: tuple
    added: tuple = ()
    handovers: tuple = ()
    visited: tuple = ()


class CapabilityGraph:
    def __init__(self, servers):
        self.manifests = {}
        self._by_precondition = defaultdict(list)
        for server, tools in servers.items():
            for raw in tools:
                fields = dict(raw)
                for edge in (
                    "target_entities", "precondition_states", "output_states", "allowed_profiles"
                ):
                    fields[edge] = tuple(fields[edge])
                tool = Manifest(server=server, **fields)
                if tool.name in self.manifests:
                    raise ValueError(f"Duplicate tool name: {tool.name}")
                self.manifests[tool.name] = tool
                for state in tool.precondition_states:
                    self._by_precondition[state].append(tool)

    @staticmethod
    def _matches(tool, entity, state, profile):
        return (
            entity in tool.target_entities
            and state in tool.precondition_states
            and profile in tool.allowed_profiles
        )

    def route(self, entity, state, profile, *, employee_permissions=None):
        tools = tuple(
            tool for tool in self._by_precondition[state]
            if self._matches(tool, entity, state, profile)
            and (
                employee_permissions is None or tool.risk_level == "read_draft"
                or tool.permission in employee_permissions
            )
        )[:4]
        if len(tools) < 2:
            raise ValueError(f"Insufficient tool candidates for {entity}/{state}/{profile}")
        return tools

    def expand(self, producer, previous_state, new_state, entity, profile, domain, mounted):
        if (
            previous_state == new_state
            or producer not in mounted
            or new_state not in producer.output_states
            or entity not in producer.target_entities
        ):
            return Expansion(tuple(mounted))

        eligible = []
        handovers = {}
        visited = []
        frontier = deque([(new_state, 1)])
        seen_states = set()
        while frontier:
            edge_state, hop = frontier.popleft()
            if edge_state in seen_states:
                continue
            seen_states.add(edge_state)
            for tool in self._by_precondition[edge_state]:
                if entity not in tool.target_entities:
                    continue
                foreign_write = tool.domain != domain and tool.risk_level != "read_draft"
                matches = self._matches(tool, entity, new_state, profile) and not foreign_write
                visited.append({
                    "tool": tool.name, "hop": hop, "edge_state": edge_state,
                    "matches_current_route": matches,
                })
                if matches and tool not in mounted and tool not in eligible:
                    eligible.append(tool)
                elif new_state in tool.precondition_states and foreign_write:
                    handovers[tool.name] = {
                        "signal": "handover_to_master", "target_domain": tool.domain,
                        "tool": tool.name, "state": new_state,
                        "allowed_profiles": list(tool.allowed_profiles),
                    }
                if hop == 1 and matches:
                    frontier.extend((output, hop + 1) for output in tool.output_states)

        retained = [
            tool for tool in mounted if self._matches(tool, entity, new_state, profile)
            and (tool.domain == domain or tool.risk_level == "read_draft")
        ]
        # Reserve room for at least one newly applicable tool when all slots were occupied.
        added = tuple(eligible[:max(1, 4 - len(retained))])
        tools = tuple(retained[:4 - len(added)]) + added if added else tuple(mounted)
        if len(tools) < 2:
            raise ValueError("Expansion would leave fewer than 2 usable tools")
        return Expansion(tools, added, tuple(handovers.values()), tuple(visited))

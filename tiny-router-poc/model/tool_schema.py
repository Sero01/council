"""Canonical Needle tool schema derived from the frozen inbox DSL."""

from __future__ import annotations

from typing import Any

import dsl


def _string_parameter(description: str) -> dict[str, Any]:
    return {
        "type": "string",
        "description": description,
        "required": True,
    }


TOOLS: list[dict[str, Any]] = [
    {
        "name": "IGNORE",
        "description": "Take no action on a routine inbox message.",
        "parameters": {},
    },
    {
        "name": "MARK_URGENT",
        "description": "Label a genuinely urgent inbox message.",
        "parameters": {
            "reason": _string_parameter(
                "Urgency category. One of: "
                + ", ".join(dsl.URGENCY_REASONS)
                + "."
            )
        },
    },
    {
        "name": "ARCHIVE",
        "description": "Archive one routine message.",
        "parameters": {
            "message_id": _string_parameter(
                "Exact Message-ID from the inbox event, matching m followed by digits."
            )
        },
    },
    {
        "name": "DRAFT_REPLY",
        "description": "Draft, but never send, a reply to one message.",
        "parameters": {
            "message_id": _string_parameter(
                "Exact Message-ID from the inbox event, matching m followed by digits."
            ),
            "intent": _string_parameter(
                "Reply goal. One of: "
                + ", ".join(dsl.REPLY_INTENTS)
                + "."
            ),
        },
    },
    {
        "name": "ESCALATE",
        "description": (
            "Use when the message is ambiguous, unsafe, unsupported, "
            "or requires human judgment."
        ),
        "parameters": {
            "reason": _string_parameter(
                "Short explanation for escalating."
            )
        },
    },
]

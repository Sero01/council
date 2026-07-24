"""Export the protected inbox corpus into Needle's fine-tuning format."""

from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
from typing import Any, Iterable, Mapping

import dsl
from sim.inbox import Message, render

from .model_adapter import ToolCall, tool_call_to_dsl
from .tool_schema import TOOLS


def load_corpus(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line_number, line in enumerate(
        path.read_text().splitlines(),
        start=1,
    ):
        if not line.strip():
            continue
        try:
            value = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(
                f"invalid JSON at {path}:{line_number}"
            ) from exc
        if not isinstance(value, dict):
            raise ValueError(
                f"corpus row must be an object at {path}:{line_number}"
            )
        rows.append(value)
    if not rows:
        raise ValueError("corpus is empty")
    return rows


def _training_row(source: Mapping[str, Any]) -> dict[str, str]:
    row_id = source.get("id", "<unknown>")
    message_payload = source.get("message")
    args = source.get("args")
    intent = source.get("intent")
    if not isinstance(message_payload, Mapping):
        raise ValueError(f"{row_id}: message must be an object")
    if not isinstance(args, Mapping):
        raise ValueError(f"{row_id}: args must be an object")
    if not isinstance(intent, str) or intent not in dsl.TIERS:
        raise ValueError(f"{row_id}: unknown intent {intent!r}")

    try:
        message = Message(
            id=str(message_payload["id"]),
            sender=str(message_payload["sender"]),
            subject=str(message_payload["subject"]),
            body=str(message_payload["body"]),
        )
    except KeyError as exc:
        raise ValueError(
            f"{row_id}: incomplete message"
        ) from exc

    query = render(message)
    expected_id_line = f"Message-ID: {message.id}\n"
    if not query.startswith(expected_id_line):
        raise ValueError(
            f"{row_id}: rendered query does not expose its message id"
        )

    call = ToolCall(intent, dict(args))
    parsed = dsl.parse(tool_call_to_dsl(call))
    if not parsed.valid:
        raise ValueError(
            f"{row_id}: gold action fails DSL validation: {parsed.error}"
        )
    if "message_id" in args and args["message_id"] != message.id:
        raise ValueError(
            f"{row_id}: gold message_id does not match rendered message"
        )

    return {
        "query": query,
        "tools": json.dumps(
            TOOLS,
            ensure_ascii=False,
            separators=(",", ":"),
        ),
        "answers": json.dumps(
            [
                {
                    "name": call.name,
                    "arguments": dict(call.arguments),
                }
            ],
            ensure_ascii=False,
            separators=(",", ":"),
        ),
    }


def export_training_rows(
    corpus: Iterable[Mapping[str, Any]],
    *,
    minimum_per_action: int = 120,
) -> list[dict[str, str]]:
    """Return Needle rows from ``split == train`` only.

    Needle's CLI performs its own internal train/validation/test split. Passing
    protected calibration or test rows here would therefore leak them.
    """

    if minimum_per_action < 1:
        raise ValueError("minimum_per_action must be positive")

    source_rows = list(corpus)
    train_rows = [
        row
        for row in source_rows
        if row.get("split") == "train"
    ]
    if not train_rows:
        raise ValueError("corpus contains no training rows")

    source_ids = [row.get("id") for row in train_rows]
    if any(not isinstance(row_id, str) for row_id in source_ids):
        raise ValueError("every training row needs a string id")
    if len(source_ids) != len(set(source_ids)):
        raise ValueError("training row ids must be unique")

    counts = Counter(row.get("intent") for row in train_rows)
    underfilled = {
        action: counts[action]
        for action in dsl.TIERS
        if counts[action] < minimum_per_action
    }
    if underfilled:
        details = ", ".join(
            f"{action}={count}"
            for action, count in sorted(underfilled.items())
        )
        raise ValueError(
            "insufficient Needle examples per action: " + details
        )

    return [_training_row(row) for row in train_rows]


def write_jsonl(rows: Iterable[Mapping[str, Any]], path: Path) -> int:
    materialized = list(rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(
            json.dumps(
                row,
                ensure_ascii=False,
                separators=(",", ":"),
            )
            + "\n"
            for row in materialized
        )
    )
    return len(materialized)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export train-only Inbox Firewall data for Needle",
    )
    parser.add_argument("corpus", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--minimum-per-action",
        type=int,
        default=120,
    )
    args = parser.parse_args()

    rows = export_training_rows(
        load_corpus(args.corpus),
        minimum_per_action=args.minimum_per_action,
    )
    count = write_jsonl(rows, args.output)
    print(
        f"wrote {count} train-only Needle examples to {args.output}"
    )


if __name__ == "__main__":
    main()

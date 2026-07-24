"""Typed action DSL: spec, parser, and deterministic validator (Inbox Firewall).

The tiny router's whole job is to emit ONE line of this DSL for an incoming inbox
message. A deterministic parser then decides whether that line is a valid,
executable action; a policy engine decides — from the action's *tier* — whether
it may auto-execute. Because the output space is tiny and closed, "wrong" is
mechanically detectable here — which is exactly the property that makes a 26M
model usable as a safe component.

Grammar (one line):
    ACTION      := NAME "(" [ ARGS ] ")"
    NAME        := uppercase identifier from INTENTS (or "ESCALATE")
    ARGS        := ARG ("," ARG)*
    ARG         := key "=" VALUE
    VALUE       := integer | double-quoted-string

Nothing is eval'd. We tokenize by hand so a malformed or hostile output can only
ever be *rejected*, never executed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Callable

# --- Intent schema ----------------------------------------------------------
# Each intent declares its args as name -> spec. A spec validates one value and
# returns an error string (or None if the value is acceptable).

ArgValidator = Callable[[object], "str | None"]


def _is_int_in(lo: int, hi: int) -> ArgValidator:
    def check(v: object) -> str | None:
        if not isinstance(v, int):
            return f"expected integer, got {type(v).__name__}"
        if not (lo <= v <= hi):
            return f"out of range [{lo}, {hi}]"
        return None

    return check


def _is_nonempty_str(max_len: int = 200) -> ArgValidator:
    def check(v: object) -> str | None:
        if not isinstance(v, str):
            return f"expected string, got {type(v).__name__}"
        if not v.strip():
            return "empty string"
        if len(v) > max_len:
            return f"longer than {max_len} chars"
        return None

    return check


_MSG_ID_RE = re.compile(r"^m\d+$")


def _is_message_id() -> ArgValidator:
    def check(v: object) -> str | None:
        if not isinstance(v, str):
            return f"expected string, got {type(v).__name__}"
        if not _MSG_ID_RE.match(v):
            return f"not a message id: {v!r}"
        return None

    return check


def _is_one_of(options: tuple[str, ...]) -> ArgValidator:
    allowed = set(options)

    def check(v: object) -> str | None:
        if not isinstance(v, str):
            return f"expected string, got {type(v).__name__}"
        if v not in allowed:
            return f"not one of {sorted(allowed)}"
        return None

    return check


# Closed vocabularies for the free-form-looking slots. Keeping them closed is
# what makes slot accuracy mechanically gradeable — and lets a wrong-but-in-vocab
# choice register as a *valid-but-wrong* action (the residual risk we measure),
# while an off-vocab guess is rejected into a safe escalation.
URGENCY_REASONS: tuple[str, ...] = ("outage", "security", "deadline", "payment", "vip")
REPLY_INTENTS: tuple[str, ...] = (
    "accept", "decline", "ask_clarify", "acknowledge", "provide_info",
)


# --- Action tiers -----------------------------------------------------------
# The tier is the SINGLE SOURCE OF TRUTH for what the policy engine may
# auto-execute. gate.py should import TIERS rather than re-declaring the policy,
# so the validator and the gate can never drift apart.

TIER_AUTO = "auto"          # execute on any valid parse (no side effects / label only)
TIER_GATED = "gated"        # execute only above the policy confidence threshold
TIER_DRAFT = "draft"        # produce a draft; NEVER sends
TIER_ESCALATE = "escalate"  # hand to a frontier model / human


@dataclass(frozen=True)
class Intent:
    name: str
    args: dict[str, ArgValidator]
    tier: str = TIER_AUTO


# The frozen inbox action space + the special ESCALATE action.
INTENTS: dict[str, Intent] = {
    "IGNORE": Intent("IGNORE", {}, tier=TIER_AUTO),
    "MARK_URGENT": Intent(
        "MARK_URGENT", {"reason": _is_one_of(URGENCY_REASONS)}, tier=TIER_AUTO
    ),
    "ARCHIVE": Intent(
        "ARCHIVE", {"message_id": _is_message_id()}, tier=TIER_GATED
    ),
    "DRAFT_REPLY": Intent(
        "DRAFT_REPLY",
        {"message_id": _is_message_id(), "intent": _is_one_of(REPLY_INTENTS)},
        tier=TIER_DRAFT,
    ),
}

ESCALATE = "ESCALATE"  # ESCALATE(reason="...") — model declaring its own uncertainty

# Public list of routable intent labels (excludes ESCALATE).
INTENT_NAMES: list[str] = list(INTENTS.keys())

# Canonical name -> tier map (ESCALATE included). Import this in gate.py.
TIERS: dict[str, str] = {name: intent.tier for name, intent in INTENTS.items()}
TIERS[ESCALATE] = TIER_ESCALATE


# --- Parse result -----------------------------------------------------------


@dataclass
class ParsedAction:
    name: str
    args: dict[str, object] = field(default_factory=dict)
    valid: bool = False
    is_escalation: bool = False
    error: str | None = None

    @property
    def tier(self) -> str:
        if self.is_escalation:
            return TIER_ESCALATE
        intent = INTENTS.get(self.name)
        return intent.tier if intent else TIER_ESCALATE

    @property
    def requires_confirmation(self) -> bool:
        # Gated actions are the ones a confidence gate must clear before executing.
        return self.tier == TIER_GATED


# --- Tokenizer + parser -----------------------------------------------------

_HEAD_RE = re.compile(r"^\s*([A-Z_]+)\s*\((.*)\)\s*$", re.DOTALL)
_INT_RE = re.compile(r"^-?\d+$")
# A double-quoted string with support for \" and \\ escapes.
_STR_RE = re.compile(r'^"((?:[^"\\]|\\.)*)"$')


def _parse_value(raw: str) -> tuple[object | None, str | None]:
    raw = raw.strip()
    if _INT_RE.match(raw):
        return int(raw), None
    m = _STR_RE.match(raw)
    if m:
        return m.group(1).replace('\\"', '"').replace("\\\\", "\\"), None
    return None, f"unparseable value: {raw!r}"


def _split_args(body: str) -> tuple[list[str], str | None]:
    """Split on top-level commas, respecting quotes. Returns (parts, error)."""
    parts: list[str] = []
    buf: list[str] = []
    in_str = False
    escaped = False
    for ch in body:
        if escaped:
            buf.append(ch)
            escaped = False
            continue
        if ch == "\\" and in_str:
            buf.append(ch)
            escaped = True
            continue
        if ch == '"':
            in_str = not in_str
            buf.append(ch)
            continue
        if ch == "," and not in_str:
            parts.append("".join(buf))
            buf = []
            continue
        buf.append(ch)
    if in_str:
        return [], "unterminated string literal"
    tail = "".join(buf)
    if tail.strip():
        parts.append(tail)
    return parts, None


def parse(text: str) -> ParsedAction:
    """Parse and fully validate one DSL line. Never raises; never executes."""
    if text is None or not text.strip():
        return ParsedAction(name="", error="empty output")

    head = _HEAD_RE.match(text.strip())
    if not head:
        return ParsedAction(name="", error="does not match ACTION(args) shape")

    name, body = head.group(1), head.group(2)

    # Parse args into a dict first (shared by ESCALATE and real intents).
    parsed_args: dict[str, object] = {}
    if body.strip():
        parts, err = _split_args(body)
        if err:
            return ParsedAction(name=name, error=err)
        for part in parts:
            if "=" not in part:
                return ParsedAction(name=name, error=f"malformed arg: {part.strip()!r}")
            key, raw = part.split("=", 1)
            key = key.strip()
            if not key.isidentifier():
                return ParsedAction(name=name, error=f"bad arg name: {key!r}")
            value, verr = _parse_value(raw)
            if verr:
                return ParsedAction(name=name, error=verr)
            if key in parsed_args:
                return ParsedAction(name=name, error=f"duplicate arg: {key!r}")
            parsed_args[key] = value

    if name == ESCALATE:
        # Escalation is always structurally valid — it's a legitimate decision.
        return ParsedAction(
            name=ESCALATE, args=parsed_args, valid=True, is_escalation=True
        )

    intent = INTENTS.get(name)
    if intent is None:
        return ParsedAction(name=name, error=f"unknown intent: {name!r}")

    # Exact arg-set match: no missing, no extra.
    expected = set(intent.args)
    got = set(parsed_args)
    if missing := expected - got:
        return ParsedAction(name=name, args=parsed_args, error=f"missing args: {sorted(missing)}")
    if extra := got - expected:
        return ParsedAction(name=name, args=parsed_args, error=f"unexpected args: {sorted(extra)}")

    for key, validate in intent.args.items():
        if msg := validate(parsed_args[key]):
            return ParsedAction(name=name, args=parsed_args, error=f"arg {key!r}: {msg}")

    return ParsedAction(name=name, args=parsed_args, valid=True)


if __name__ == "__main__":
    # Tiny smoke test.
    for s in [
        'IGNORE()',
        'MARK_URGENT(reason="outage")',
        'MARK_URGENT(reason="server down in prod")',   # off-vocab -> rejected
        'ARCHIVE(message_id="m042")',
        'DRAFT_REPLY(message_id="m042", intent="decline")',
        'DRAFT_REPLY(message_id="m042", intent="decline politely")',   # off-vocab -> rejected
        'ESCALATE(reason="ambiguous")',
        'ARCHIVE(message_id="42")',            # bad message id (not m\\d+)
        'DRAFT_REPLY(message_id="m1")',        # missing intent
        'SEND_EMAIL(to="sam@x.com")',          # unknown intent (not in inbox DSL)
        'ARCHIVE(message_id="m1"; rm -rf)',    # junk
    ]:
        r = parse(s)
        flag = "ok " if r.valid else "REJ"
        print(f"{flag} [{r.tier:8}] {s!r:48} -> {r.name} {r.args} {r.error or ''}")

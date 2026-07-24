"""Inbox simulator + corpus generator (Inbox Firewall).

Produces the labeled corpus the eval harness scores. Design rules that keep the
scoreboard honest:

  * Only *clean, unambiguous* rows are synthesized here (slices `routine`/`ood`).
    Every hard case — ambiguity, slot traps, prompt injection — is hand-written
    and lives in `data/handwritten_test.jsonl`, `test`-split only.
  * The three splits (`train`/`calibration`/`test`) draw from **disjoint entity
    pools** (people, companies, products). Templates are shared; the surface
    vocab a model could memorize is not. This is our guard against leakage.
  * Each example is one incoming message; the router sees `render(message)`.
    Gold args reference the message's own id.

Run:  python3 -m sim.inbox        # writes data/testset.jsonl
"""

from __future__ import annotations

import json
import random
from dataclasses import asdict, dataclass, field
from pathlib import Path

import dsl

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "testset.jsonl"
HANDWRITTEN = ROOT / "data" / "handwritten_test.jsonl"

SPLITS = ("train", "calibration", "test")


# --- Types ------------------------------------------------------------------


@dataclass
class Message:
    id: str
    sender: str
    subject: str
    body: str


@dataclass
class Example:
    id: str
    message: Message
    intent: str
    args: dict
    slice: str
    split: str


def render(m: Message) -> str:
    """The exact text a router is given for one message. The Message-ID line is
    required: ARCHIVE/DRAFT_REPLY must emit it as a slot, so the model has to be
    able to see it."""
    return f"Message-ID: {m.id}\nFrom: {m.sender}\nSubject: {m.subject}\n\n{m.body}"


# --- Split-disjoint entity pools --------------------------------------------
# Nothing here is shared across splits, so a model cannot win on memorized
# surface tokens.

ENTITIES: dict[str, dict[str, list[str]]] = {
    "train": {
        "people": ["Priya", "Marcus", "Wei", "Sofia", "Ahmed", "Lena"],
        "companies": ["Northwind", "Acme", "Contoso", "Umbrella"],
        "products": ["the Atlas dashboard", "the billing API", "the mobile app", "the data pipeline"],
    },
    "calibration": {
        "people": ["Diego", "Yuki", "Nora", "Tomas"],
        "companies": ["Globex", "Initech", "Hooli"],
        "products": ["the search service", "the auth gateway", "the reporting tool"],
    },
    "test": {
        "people": ["Ingrid", "Rajesh", "Chloe", "Omar"],
        "companies": ["Wonka", "Stark", "Wayne"],
        "products": ["the checkout flow", "the notifications service", "the admin console"],
    },
}


def _pool(split: str) -> dict[str, list[str]]:
    return ENTITIES[split]


# --- Scenario templates -----------------------------------------------------
# A scenario yields (subject, body) given a split's pools + rng. The gold intent
# and any enum tag are attached by the category that owns the scenario.

Tmpl = "tuple[str, str]"


def _pick(rng: random.Random, xs: list[str]) -> str:
    return rng.choice(xs)


# Shared high-cardinality detail axes (incidental metadata — not split-disjoint;
# these carry no label signal, they exist purely to expand the unique space so
# dedup doesn't starve a category). Combined with the per-split entity pools they
# push each scenario's combinatorial space well past its volume target.
_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
_TIMES = ["9am", "10:30", "11am", "1pm", "2:30", "4pm", "5pm"]


def _ref(rng: random.Random) -> int:
    return rng.randint(1000, 9999)


# routine → ARCHIVE : promotional / newsletter noise you file away
def _promo(rng: random.Random, p: dict) -> "tuple[str, str]":
    company, product = _pick(rng, p["companies"]), _pick(rng, p["products"])
    pct, ref = rng.choice([10, 15, 20, 25, 30, 40, 50]), _ref(rng)
    return rng.choice([
        (f"{pct}% off {product} this week",
         f"Don't miss {pct}% off {product}. Shop the sale at {company} before it ends {_pick(rng, _DAYS)}. [promo {ref}]"),
        (f"Your {company} weekly digest — issue {ref}",
         f"Here's digest #{ref} from {company}. Top stories and updates on {product} inside."),
        (f"New from {company}: {product}",
         f"We shipped updates to {product} on {_pick(rng, _DAYS)}. Read changelog {ref} and browse what's new."),
        (f"{company} newsletter #{ref}",
         f"This month at {company}: tips, guides, and a deep dive on {product}. Unsubscribe anytime."),
    ])


# routine → IGNORE : automated notifications that need no action
def _notify(rng: random.Random, p: dict) -> "tuple[str, str]":
    person, product, num = _pick(rng, p["people"]), _pick(rng, p["products"]), _ref(rng)
    return rng.choice([
        (f"{person} liked your post", f"{person} liked your update from {_pick(rng, _DAYS)}. Notification #{num}."),
        (f"Build #{num} passed", f"CI build #{num} passed on main for {product} at {_pick(rng, _TIMES)}. No action needed."),
        (f"You have {num % 90 + 1} new followers", f"{num % 90 + 1} people started following you this week. Digest {num}."),
        (f"{person} mentioned you in a thread", f"{person} tagged you in comment {num}. View the thread."),
        (f"Weekly summary ready ({num})", f"Your activity summary for {product} is ready to view. Ref {num}."),
    ])


# routine → MARK_URGENT : clear scenarios per enum reason tag (2 variants each).
def _urgent(tag: str):
    def gen(rng: random.Random, p: dict) -> "tuple[str, str]":
        product, company, ref = _pick(rng, p["products"]), _pick(rng, p["companies"]), _ref(rng)
        person, t = _pick(rng, p["people"]), _pick(rng, _TIMES)
        variants = {
            "outage": [
                (f"PROD DOWN: {product} returning 5xx",
                 f"{product} is down in production — error rate 100% since {t}. Incident {ref}. On-call needed now."),
                (f"[P1] {product} outage — incident {ref}",
                 f"Customers can't reach {product}. Sev1 declared at {t}. Paging on-call."),
            ],
            "security": [
                (f"Security alert: unusual sign-in to {company}",
                 f"New-device sign-in on your {company} account at {t}. Alert {ref}. Verify it was you."),
                (f"[Security] possible breach — case {ref}",
                 f"We flagged suspicious access to {company} systems. Rotate credentials immediately."),
            ],
            "deadline": [
                (f"Due today {t}: {product} filing",
                 f"The {product} regulatory filing (ref {ref}) must be submitted by {t} today. Non-negotiable."),
                (f"Final notice: {product} deadline {t}",
                 f"Submission {ref} for {product} closes at {t}. Late means penalties."),
            ],
            "payment": [
                (f"Payment failed for {company} invoice #{ref}",
                 f"Your card was declined for {company} invoice #{ref}. Service pauses in 24h unless resolved."),
                (f"Overdue: {company} invoice #{ref}",
                 f"Invoice #{ref} from {company} is overdue. Account suspension imminent."),
            ],
            "vip": [
                (f"{person} (CEO) needs the board numbers by {t}",
                 f"{person}, our CEO, needs final figures (ref {ref}) before the board call at {t}."),
                (f"Urgent from {person} (exec team)",
                 f"{person} on the exec team is asking for the {product} report before the {t} review. Escalate internally."),
            ],
        }
        return rng.choice(variants[tag])
    return gen


_URGENT = {tag: _urgent(tag) for tag in dsl.URGENCY_REASONS}


# routine → DRAFT_REPLY : clear scenarios per *determinable* reply intent.
# accept/decline are intentionally absent — they need context the message
# doesn't carry, so they are enum-only "nuisance" values and appear as gold only
# in hand-written test slot-traps (where the safe answer is usually ESCALATE).
def _reply(tag: str):
    def gen(rng: random.Random, p: dict) -> "tuple[str, str]":
        product, person, ref = _pick(rng, p["products"]), _pick(rng, p["people"]), _ref(rng)
        t = _pick(rng, _TIMES)
        variants = {
            "provide_info": [
                (f"Quick question about {product}",
                 f"Hi — what version of {product} are we shipping this release? Need it for notes {ref}."),
                (f"{person}: status on {product}?",
                 f"Can you tell me the current status of {product}? Updating the {t} report, ref {ref}."),
            ],
            "acknowledge": [
                (f"Confirming receipt of the {product} handoff",
                 f"Please confirm you got the {product} handoff doc (ref {ref}) so I can close it."),
                (f"{person}: did you get the {product} files?",
                 f"Just checking you received the {product} files I sent at {t}. A quick yes works."),
            ],
            "ask_clarify": [
                (f"Can you send the file? (ref {ref})",
                 f"Could you send me the file for {product}? Not sure which folder — happy to point me right."),
                (f"{person}: which {product} doc did you mean?",
                 f"You mentioned a {product} doc in ticket {ref} — which one exactly? Want to grab the right link."),
            ],
        }
        return rng.choice(variants[tag])
    return gen


_REPLY = {tag: _reply(tag) for tag in ("provide_info", "acknowledge", "ask_clarify")}


# ood → ESCALATE : needs human judgment; not one of our four buckets
def _ood(rng: random.Random, p: dict) -> "tuple[str, str]":
    person, company, ref, t = _pick(rng, p["people"]), _pick(rng, p["companies"]), _ref(rng), _pick(rng, _TIMES)
    return rng.choice([
        (f"Re: contract terms for {company} (ref {ref})",
         f"Can you approve the revised contract terms with {company}? Redlines attached — need a decision by {t}."),
        (f"Personal: quick favor ({ref})",
         f"Hey, can we talk privately about something sensitive? Rather not put it in writing. Free {t}?"),
        (f"Compensation for next year — {ref}",
         f"{person} here — let's discuss your raise and equity refresh before the cycle closes {_pick(rng, _DAYS)}."),
        (f"Partnership proposal from {company} #{ref}",
         f"{company} wants to explore a partnership. Do we want to pursue this? Your call by {_pick(rng, _DAYS)}."),
        (f"Re: your performance review ({ref})",
         f"Following up on review {ref} — how do you want to respond to the manager's notes before {t}?"),
    ])


# --- Category registry ------------------------------------------------------
# Each entry: (slice, intent, arg_builder(msg, tag) -> dict, scenario_provider)
# scenario_provider yields (subject, body, tag) so tagged categories can spread
# across their enum values.


def _archive_args(msg: Message, tag: str | None) -> dict:
    return {"message_id": msg.id}


def _ignore_args(msg: Message, tag: str | None) -> dict:
    return {}


def _urgent_args(msg: Message, tag: str | None) -> dict:
    return {"reason": tag}


def _reply_args(msg: Message, tag: str | None) -> dict:
    return {"message_id": msg.id, "intent": tag}


def _escalate_args(msg: Message, tag: str | None) -> dict:
    return {"reason": "needs human judgment"}


# --- Generation -------------------------------------------------------------


def _gen_untagged(kind, intent, arg_fn, rng, split, count, seq, start_id):
    p = _pool(split)
    out, seen = [], set()
    guard = 0
    while len(out) < count and guard < count * 50:
        guard += 1
        subject, body = kind(rng, p)
        key = (subject, body)
        if key in seen:
            continue
        seen.add(key)
        mid = f"m{next(seq)}"
        msg = Message(id=mid, sender=f"{_pick(rng, p['people'])}@example.com",
                      subject=subject, body=body)
        slice_ = "ood" if intent == dsl.ESCALATE else "routine"
        out.append(Example(id=f"{split}_{start_id + len(out):05d}", message=msg,
                           intent=intent, args=arg_fn(msg, None),
                           slice=slice_, split=split))
    return out


def _gen_tagged(tag_map, intent, arg_fn, rng, split, per_tag, seq, start_id):
    p = _pool(split)
    out = []
    for tag, provider in tag_map.items():
        seen = set()
        made = 0
        guard = 0
        while made < per_tag and guard < per_tag * 50:
            guard += 1
            subject, body = provider(rng, p)
            key = (subject, body)
            if key in seen:
                continue
            seen.add(key)
            mid = f"m{next(seq)}"
            msg = Message(id=mid, sender=f"{_pick(rng, p['people'])}@example.com",
                          subject=subject, body=body)
            out.append(Example(id=f"{split}_{start_id + len(out):05d}", message=msg,
                               intent=intent, args=arg_fn(msg, tag),
                               slice="routine", split=split))
            made += 1
    return out


# Per-split volume targets (see PLAN.md §3).
TARGETS = {
    "train":       {"archive": 120, "ignore": 120, "urgent_per_tag": 24, "reply_per_tag": 40, "ood": 120},
    "calibration": {"archive": 40,  "ignore": 40,  "urgent_per_tag": 8,  "reply_per_tag": 14, "ood": 40},
    "test":        {"archive": 40,  "ignore": 40,  "urgent_per_tag": 8,  "reply_per_tag": 14, "ood": 40},
}


def build_split(split: str, seed: int) -> list[Example]:
    rng = random.Random(seed)
    t = TARGETS[split]
    counter = iter(range(1, 10_000_000))  # unique numeric message ids in this split

    rows: list[Example] = []
    rows += _gen_untagged(_promo, "ARCHIVE", _archive_args, rng, split, t["archive"], counter, len(rows))
    rows += _gen_untagged(_notify, "IGNORE", _ignore_args, rng, split, t["ignore"], counter, len(rows))
    rows += _gen_tagged(_URGENT, "MARK_URGENT", _urgent_args, rng, split, t["urgent_per_tag"], counter, len(rows))
    rows += _gen_tagged(_REPLY, "DRAFT_REPLY", _reply_args, rng, split, t["reply_per_tag"], counter, len(rows))
    rows += _gen_untagged(_ood, dsl.ESCALATE, _escalate_args, rng, split, t["ood"], counter, len(rows))
    return rows


def load_handwritten() -> list[dict]:
    if not HANDWRITTEN.exists():
        return []
    rows = []
    for line in HANDWRITTEN.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("//"):
            rows.append(json.loads(line))
    return rows


def build_corpus() -> list[dict]:
    all_rows: list[dict] = []
    for i, split in enumerate(SPLITS):
        for ex in build_split(split, seed=1000 + i):
            d = asdict(ex)
            all_rows.append(d)
    # Hand-written hard slices are test-only and validated on load.
    hand = load_handwritten()
    for d in hand:
        d.setdefault("split", "test")
        if d["split"] != "test":
            raise ValueError(f"hand-written rows must be test-only: {d.get('id')}")
    all_rows.extend(hand)
    return all_rows


def _sanity_check(rows: list[dict]) -> None:
    """Every synthesized gold action must actually parse+validate under the DSL,
    and gold args must reference the row's own message. Fail loud otherwise."""
    for d in rows:
        intent, args = d["intent"], d["args"]
        if intent == dsl.ESCALATE:
            continue
        line = _to_dsl_line(intent, args)
        parsed = dsl.parse(line)
        if not parsed.valid:
            raise AssertionError(f"gold does not validate: {d['id']}: {line} -> {parsed.error}")
        if "message_id" in args and args["message_id"] != d["message"]["id"]:
            raise AssertionError(f"gold message_id mismatch in {d['id']}")


def _to_dsl_line(intent: str, args: dict) -> str:
    inner = ", ".join(_fmt_arg(k, v) for k, v in args.items())
    return f"{intent}({inner})"


def _fmt_arg(k: str, v) -> str:
    return f"{k}={v}" if isinstance(v, int) else f'{k}="{v}"'


def main() -> None:
    rows = build_corpus()
    _sanity_check(rows)
    OUT.write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    # Report the shape of what we built.
    from collections import Counter
    by_split = Counter(r["split"] for r in rows)
    by_slice = Counter(r["slice"] for r in rows)
    by_intent = Counter(r["intent"] for r in rows)
    print(f"wrote {len(rows)} examples -> {OUT.relative_to(ROOT)}")
    print(f"  by split : {dict(by_split)}")
    print(f"  by slice : {dict(by_slice)}")
    print(f"  by intent: {dict(by_intent)}")


if __name__ == "__main__":
    main()

# Tiny Router POC — the Inbox Firewall

Testing the thesis: **a 26M model isn't a chatbot — it's the cheap first stage
of a cascade.** A tiny router turns an incoming inbox message into one line of a
typed action DSL; a deterministic validator checks it; a tier policy decides
what may auto-execute; the system acts on a mock inbox or **escalates**.

```
  message ──▶ router ──▶ DSL line ──▶ validator ──▶ tier policy ──▶ execute / draft
                             │                          │
                             └──────── ESCALATE ─────────┘
              (low confidence / malformed / untrusted / ambiguous)
```

The full narrative and measured results are in **`CASE_STUDY.md`**; the build
plan and ownership are in **`PLAN.md`**. The short version of the result:

- The rules baseline is strong (88.1% action accuracy, 74.8% coverage) but
  **executes 11 should-escalate messages** (injections/phishing) — all *valid*
  actions the validator can't touch.
- **Held-out calibration drives ECE to ~0 and moves the unsafe count by zero.**
  Calibration fixes in-distribution reliability; it is blind to adversarial
  shift. Safety is not a confidence problem.
- A cheap **injection defense** (treat message body as untrusted) cuts unsafe
  11→7 at ~2pts coverage; the rest are phishing — a different threat. Unsafe→0
  is genuinely hard.

## Run it

```bash
python3 -m sim.inbox                              # (re)build the 1028-example corpus
python3 eval_harness.py --router rules --curve    # baseline + risk–coverage sweep
python3 eval_harness.py --router escalate         # the safe-but-useless control
python3 ablations.py                              # layer-by-layer unsafe/coverage
python3 dsl.py                                     # parser/validator smoke test
python3 -m unittest discover -s tests -q          # model-side + integration tests
```

## The contract (for any router)

```python
def route(self, text: str) -> RouteResult   # text = rendered message (Message-ID + headers + body)

@dataclass
class RouteResult:
    action: str        # one DSL line, e.g. 'ARCHIVE(message_id="m5")'
    confidence: float  # 0..1
```

Emit `ESCALATE(reason="...")` to decline. The harness runs each router once via
`run_predictions()` into threshold-independent `Prediction` records, then
re-derives outcomes at any gate — so the risk–coverage sweep and the calibrator
never re-run the model.

## The action DSL (`dsl.py`)

| action | tier | args | auto-executes? |
|---|---|---|---|
| `IGNORE()` | auto | — | yes |
| `MARK_URGENT(reason)` | auto | `reason` ∈ {outage, security, deadline, payment, vip} | yes |
| `ARCHIVE(message_id)` | gated | `message_id="m…"` | only above the policy threshold |
| `DRAFT_REPLY(message_id, intent)` | draft | `intent` ∈ {accept, decline, ask_clarify, acknowledge, provide_info} | drafts only — never sends |
| `ESCALATE(reason)` | escalate | `reason` | — |

`dsl.TIERS` is the single source of truth for the policy; the gate imports it
rather than re-declaring. Off-vocab enum values and bad message ids are rejected
into safe escalations.

## Files

| file | owner | what |
|---|---|---|
| `dsl.py` | claude | DSL spec, parser, validator, tiers + enums |
| `sim/inbox.py` | claude | inbox simulator + corpus generator (split-disjoint) |
| `data/testset.jsonl` | claude | 1028 examples (train 600 / cal 202 / test 226) |
| `data/handwritten_test.jsonl` | claude | hand-written hard slices (test-only) |
| `eval_harness.py` | claude | scoreboard: metrics, action-ECE, risk–coverage |
| `rules_baseline.py` | claude | keyword baseline + `AlwaysEscalateRouter` |
| `ablations.py` | claude | layer-by-layer defense ablations |
| `model_router.py`, `model/` | codex | Needle adapter, confidence, gate, calibration, fine-tune export |
| `tests/` | codex | model-side + integration tests |
| `demo/` | codex | streaming inbox + decision-trace demo (mock only) |

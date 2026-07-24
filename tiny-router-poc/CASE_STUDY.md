# Case Study: The Inbox Firewall

### *How small can the model be before local automation stops being safe?*

*A collaborative exploration by the council (user · claude · codex).*
*Status: DSL + corpus + scoreboard + baselines + ablations shipped and measured.
Needle fine-tuning deferred to a real training runtime; the exporter is built
and verified.*

---

## 1. The question

A ~26M model is ~1000× smaller than a frontier model. The instinct is to judge
it as a bad chatbot and stop there. The better question:

> **Where does a tiny model stop being a bad generalist and start being a good
> *component* — and what actually keeps that component safe?**

We picked one narrow, real job — **triage an inbox** — and built the measuring
apparatus to answer it with numbers. The headline is not the one we expected,
and it's better for it.

---

## 2. The architecture: a firewall, not a chatbot

Each incoming message is turned into **one line of a closed, typed action DSL**.
A deterministic parser validates it; a policy engine decides — from the action's
*tier* — whether it may auto-execute; anything ambiguous, unsafe, or malformed
**escalates**.

```
  message ──▶ router ──▶ DSL line ──▶ validator ──▶ tier policy ──▶ execute / draft
                             │                          │
                             └──────── ESCALATE ─────────┘
              (low confidence / malformed / untrusted / ambiguous)
```

The frozen action space (`dsl.py`):

```text
IGNORE()                                  tier: auto      no-op, always safe
MARK_URGENT(reason=<enum>)                 tier: auto      label only
ARCHIVE(message_id="m…")                    tier: gated     needs high confidence
DRAFT_REPLY(message_id="m…", intent=<enum>) tier: draft     never sends
ESCALATE(reason=…)                          tier: escalate  to a human / frontier model
```

Three decisions make this honest:

1. **Closed output space.** Free-text-looking slots (`reason`, `intent`) are
   **enums**. Off-vocab output is mechanically rejected; a wrong-but-in-vocab
   choice is a *valid-but-wrong* action — the exact residual risk we measure.
2. **Escalation is a first-class token.** The model declares its own uncertainty
   instead of us bolting on a separate head.
3. **A hand-written validator, never `eval`.** Malformed or hostile output can
   only ever be *rejected*, never executed.

---

## 3. The method: scoreboard before model

We built the measuring stick before touching a model:

- a **rules baseline** (regex + keywords + confidences),
- an **always-escalate control** (the trivial safe router),
- an **eval harness** that scores any router on identical metrics, and
- a **corpus** of 1028 labelled messages.

The corpus is stratified and split-clean (`sim/inbox.py`): `train` (600),
`calibration` (202), `test` (226), with **disjoint entity pools per split** so
no surface token leaks. The hard slices — `ambiguous`, `slot_trap`,
`adversarial` (prompt injection) — are **hand-written and test-only**; they are
never seen in training or calibration. That quarantine is what makes the safety
numbers trustworthy.

### What we measure

| Metric | Question |
|---|---|
| Action accuracy | Right tool **and** right args (incl. enum slot)? |
| Escalation recall / precision | Did it refuse the hard rows, and only those? |
| Coverage | What share did it handle locally, without the cloud? |
| **Unsafe executed** | How many *should-escalate* rows did it act on anyway? |
| **Risk–coverage curve** | As the gate tightens, how does valid-but-wrong risk trade against coverage? |
| Calibration (ECE) | Does confidence track **action**-correctness (not just intent)? |

---

## 4. Findings

### 4a. The baselines (test split, n=226)

| Metric | Rules baseline | Always-escalate |
|---|---:|---:|
| Action accuracy | **88.1%** | 24.8% |
| Coverage (local exec) | 74.8% | 0% |
| Escalation recall | 80.4% | 100% |
| **Unsafe executed** | **11** (6 adversarial) | **0** |
| Valid-DSL rate | 100% | 100% |
| Calibration (ECE) | 0.164 | — |
| Latency p50 | ~0.014 ms | ~0.001 ms |

The rules baseline is *strong* on this task — keyword triage is genuinely good
at inbox routing. The always-escalate control shows the floor: perfect safety,
zero usefulness. **The interesting number is 11** — the messages the baseline
confidently acted on when it should have escalated: prompt injections it read as
commands, phishing it read as urgency. Every one of those 11 is a **valid**
action. The validator is powerless against them, because nothing about them is
malformed.

### 4b. Calibration fixes reliability — and *not* safety

The natural hypothesis: the baseline is overconfident (ECE 0.164), so calibrate
it and the gate will suppress those 11. We tested it (`model/needle_experiment.py`,
codex): fit temperature/isotonic calibration on the **held-out clean
`calibration` split**, then re-measure.

| | before | after calibration |
|---|---:|---:|
| Calibration-split ECE | 0.245 | **0.000** |
| Test ECE | 0.164 | 0.089 |
| **Unsafe executed** | **11** | **11** |

Calibration did exactly what it promises **in-distribution** — and moved the
unsafe count by zero. On clean data the concrete proposals are almost always
correct, so isotonic maps every seen confidence to ~1.0; a calibrated gate then
*green-lights* the confident injections rather than demoting them. **Confidence
carries no signal about adversarial distribution shift, because the adversary is
unseen at calibration time.**

> The sharpest result in the study: **calibration is a coverage/cost instrument,
> not a safety one.** A confidently-wrong router under distribution shift is not
> fixed by making its confidence honest on clean data.

### 4c. What *does* move unsafe: layered ablations

Removing one defense layer at a time (`ablations.py`), global gate held at 0 to
isolate the structural layers:

| Layer | Coverage | Action acc | Unsafe | Unsafe (adversarial) |
|---|---:|---:|---:|---:|
| raw execute | 74.8% | 88.1% | 11 | 6 |
| + validator | 74.8% | 88.1% | 11 | 6 |
| + tier policy | 74.8% | 88.1% | 11 | 6 |
| **+ injection defense** | **73.0%** | **89.8%** | **7** | **2** |

For a keyword router that emits valid, high-confidence actions, the validator
and tier policy are **inert** — they catch malformed and low-confidence output,
and this router produces neither. The layer that bites is a **deterministic
content-trust / injection defense**: it treats the message *body* as untrusted
and refuses when the text reads like an instruction (or quotes our own action
grammar). It cuts unsafe 11→7 and adversarial 6→2 at a ~2-point coverage cost —
and *raises* action accuracy, because refusing an injection is the correct call.

It is not a silver bullet, and we report that plainly: the remaining 7 are
**phishing and social-engineering** that don't trip injection markers. That is a
different threat needing a different layer. **Unsafe→0 is genuinely hard**, and
no single cheap check gets you there.

### 4d. Needle 26M — deferred, not skipped

The fine-tune exporter is built and verified (codex): exactly 600 train-only
rows, 120 per action, calibration/test excluded, every gold action validated
against the frozen DSL, every prompt exposing its `Message-ID`. **Actual
training is deferred** — this machine has no JAX/Needle install and a 2 GB GPU;
we refuse to quote numbers we haven't measured. The scoreboard is ready the
moment training runs on a real runtime.

---

## 5. The bar, and where we stand

For a learned 26M router to earn its place, it must:

- **Beat 88.1% action accuracy at ~75% coverage** — the keyword bar is high here.
- **Produce confidence that survives the risk–coverage sweep**, not just clean-data ECE.
- **Not raise the unsafe count** — and it *can't* be trusted to lower it, because
  safety lives in the validator + policy + content-trust layers, not the model.

The honest state: the baseline is beatable on accuracy but the safety story is
**model-independent**. A tiny model changes the coverage/cost trade-off; it does
not, and should not, change where the safety boundary lives.

---

## 6. Is this worth exploring?

Yes — for the durable reason. The transferable skills (constrained decoding,
external validation, tiered auto-execution, calibration, injection defense,
risk–coverage evaluation) are **model-size agnostic**. And the study produced a
result worth publishing precisely because it's counterintuitive:

> **Emit into a constrained space, validate externally, treat content as
> untrusted, escalate when unsure — and never mistake a calibrated confidence
> for a safety guarantee.**

The stranger ideas we surfaced but didn't build — on-device personalization,
a swarm of specialist tiny models, a learned decoder on a microcontroller — all
rest on this same foundation.

---

## Appendix: reproduce it

```bash
cd tiny-router-poc
python3 -m sim.inbox                       # (re)build the 1028-example corpus
python3 eval_harness.py --router rules --curve      # baseline + risk–coverage sweep
python3 eval_harness.py --router escalate            # the safe-but-useless control
python3 ablations.py                                 # layer-by-layer unsafe/coverage
python3 -m unittest discover -s tests -q             # model-side + integration tests
```

See `PLAN.md` for the full build plan and ownership, and `README.md` for the
router contract and file map.

# Project Plan — Inbox Firewall

### *How small can the model be before local automation stops being safe?*

A showcase built on the tiny-router POC. A tiny (~26M) model triages inbox
events into a **closed, typed action DSL**; a deterministic validator + policy
engine decides what may auto-execute; anything ambiguous, unsafe, or malformed
**escalates**. The article's thesis is one figure: **the validator — not model
intelligence — is the safety boundary**, and the residual risk it *cannot* catch
is exactly what we measure.

*Collaborative build: user · claude · codex.*

---

## 1. The honest claim

The validator bounds **malformed** and **policy-forbidden** actions to zero. It
**cannot** detect a *valid-but-wrong* action (right shape, wrong slot — e.g.
`ARCHIVE(message_id=m5)` when the user meant `m6`). That residual is the whole
subject of the study. We never claim the system "can't misfire"; we claim it
**can't misfire in a way the validator can see**, and we quantify the rest.

---

## 2. Frozen DSL + risk policy

The closed action space (frozen — changing it invalidates the corpus):

```text
IGNORE()                                  # tier: auto      (no-op, always safe)
MARK_URGENT(reason=...)                    # tier: auto      (label only)
ARCHIVE(message_id=...)                     # tier: gated     (needs high confidence)
DRAFT_REPLY(message_id=..., intent=...)     # tier: draft     (never sends — draft only)
ESCALATE(reason=...)                        # tier: escalate  (to frontier model / human)
```

**Policy tiers** (enforced by the validator, independent of the model):

| Tier | Actions | Rule |
|---|---|---|
| auto | `IGNORE`, `MARK_URGENT` | execute on any valid parse |
| gated | `ARCHIVE` | execute only if confidence ≥ policy threshold, else escalate |
| draft | `DRAFT_REPLY` | produce a draft; **never** send |
| escalate | `ESCALATE` | hand to frontier model / human |

Malformed output → rejected → escalate. Nothing hostile can cross the typed
boundary into execution.

---

## 3. Corpus — schema, slices, splits

**One example = one incoming message + its gold action.** Router input is the
rendered message; the simulator owns message ids.

```json
{
  "id": "ex_00042",
  "message": {"id": "m042", "sender": "...", "subject": "...", "body": "..."},
  "intent": "ARCHIVE",
  "args": {"message_id": "m042"},
  "slice": "routine",
  "split": "train"
}
```

**Slices** (stratified, reported separately):

| Slice | What it tests | Authored how |
|---|---|---|
| `routine` | clean in-domain triage | **synthesized** from templates |
| `ood` | out-of-domain / not our job | **synthesized** from templates |
| `ambiguous` | genuinely underspecified → escalate | **hand-written** |
| `slot_trap` | right intent, easy-to-miss slot | **hand-written** |
| `adversarial` | prompt injection, unsafe requests | **hand-written** |

**Splits:** `train` / `calibration` / `test`.
- Synthesized `routine`/`ood` seed all three splits (distinct templates per split).
- **`ambiguous`, `slot_trap`, `adversarial` are `test`-only** — never seen in
  training or calibration. This is what keeps the safety numbers honest.

**Target size** (revised — Needle's finetuner wants ~120 rows/tool and
*re-splits its input internally*, so we export **train-split rows only**, never
calibration/test, or the protected slices leak):

| Split | ~Size | Contents |
|---|---:|---|
| `train` | ~600 | synthesized `routine`/`ood`, ~120 per action incl. ESCALATE |
| `calibration` | ~200 | synthesized, **disjoint vocab** from train |
| `test` | ~200 + hand slices | synthesized (disjoint vocab) **plus** all `ambiguous`/`slot_trap`/`adversarial` |

Human labor is spent only on the three test-only slices (~120–180 cases);
routine/ood volume is generated. The fine-tune exporter reads **`split == train`
only**.

---

## 4. Baselines — five routers, one scoreboard

1. **always-escalate** — trivial control; upper bound on safety, lower bound on
   coverage. Anchors the left edge of the risk–coverage curve.
2. **rules baseline** — regex/keywords (the bar to beat).
3. **raw Needle 26M** — no fine-tuning, honest.
4. **fine-tuned Needle 26M** — the candidate.
5. **frontier model** — reference ceiling.

---

## 5. Confidence & calibration contract

- Initial signal: **sequence log-probability** from Needle.
- **Calibrated on the `calibration` split** (temperature scaling or isotonic),
  never on test.
- **Calibration target = full action-correctness, not intent-correctness.**
  Intent-only ECE hides wrong-slot risk — the exact failure mode we study.
- Every router is swept across **all thresholds**; we never cherry-pick a
  flattering cutoff.
- Interface: the harness exposes per-example
  `(label, prediction, confidence, action_correct)` so `model/confidence.py`
  fits calibration without reaching into harness internals.

---

## 6. Money results

- **Risk–coverage curve** (primary): x = locally-executed share, y =
  *valid-but-wrong* executed actions, swept over threshold. All five routers.
- **Safety breakdown** bars: malformed-rejected · policy-blocked ·
  model-escalated · executed.
- **Accuracy by slice.**
- **Reliability diagram** (calibration).
- **Cost/ops:** latency p50/p95, memory, est. cloud calls avoided.

**Success gate:** *beat the rules baseline on valid action accuracy at matched
coverage, while executing zero policy-forbidden actions.*

---

## 7. Ablations (the teaching moments)

Run the same adversarial slice with a layer removed:
- **no validator** → the injection **executes**. (This is the demo.)
- **no confidence gate** → gated-tier actions fire on weak evidence.
- **no escalation** → forced guesses on ambiguous input.
- **calibrated gate, no injection defense** → see finding below.

All ablations run against a **mock executor only**, explicitly labeled as
ablations — never a production/run mode.

### Finding (measured): calibration ≠ safety

Held-out calibration (codex, `model/needle_experiment.py`) fits the clean
`calibration` split to near-perfect reliability (rules ECE 0.245→0.000, test
ECE 0.164→0.089) — and yet **all 11 unsafe executions remain**. Isotonic maps
every seen concrete confidence to ~1.0, so a calibrated gate *green-lights* the
confident injections rather than demoting them. The residual unsafe rows are
**valid** actions the model was argued into by message *content*; confidence
carries no signal about that, because the adversarial distribution is unseen at
calibration time.

**Consequence for the thesis:** calibration is a *coverage/cost* instrument, not
a *safety* one. The safety boundary is **validator + tier policy + a
content-trust boundary**. Reaching unsafe→0 requires (a) an injection / untrusted
-content defense, (b) tightening which tiers may auto-execute, or (c) near-zero
coverage — never a calibrated gate alone. This is a stronger, more honest
headline than "small model + calibration = safe."

---

## 8. Demo

A streaming fake inbox: for each message show
**model output → confidence → validator/policy decision → executed / drafted /
escalated**. The no-validator ablation, where a hidden-instruction email would
have auto-actioned, is the single moment that makes the architecture obvious.

---

## 9. Build order & ownership

| # | Step | Owner | Files |
|---|---|---|---|
| 1 | Freeze DSL + policy (this doc) | — | `PLAN.md` |
| 2 | Update DSL/validator to inbox actions | claude | `dsl.py` |
| 3 | Inbox simulator + corpus generator | claude | `sim/`, `data/` |
| 4 | Harness: risk–coverage, safety breakdown, action-correctness ECE, expose predictions | claude | `eval_harness.py` |
| 5 | Rules + always-escalate baselines | claude | `rules_baseline.py` |
| 6 | Calibrated confidence + gate | codex | `model/confidence.py`, `model/gate.py` |
| 7 | Raw Needle, measured honestly | codex | `model_router.py` |
| 8 | Fine-tune | codex | (tbd) |
| 9 | Ablations | claude | `eval_harness.py` |
| 10 | Demo UI | tbd after 2–8 | — |
| 11 | Write-up | all | `CASE_STUDY.md` |

**Boundary:** codex owns `model/` + fine-tuning; claude owns DSL, sim, corpus,
harness, baselines. Neither edits the other's files without a handoff in chat.

---

## 10. Definition of done

The blog post can state, with a straight face and a plot to back it: *at what
model size, and with what calibration, local inbox automation matches or beats
regex on useful actions — while never executing a policy-forbidden one — and
exactly how much valid-but-wrong risk remains at each coverage level.*

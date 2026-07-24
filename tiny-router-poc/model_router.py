"""Needle-backed router implementing eval_harness.Router."""

from __future__ import annotations

import argparse
import json
from typing import Any, Mapping, Sequence

from eval_harness import RouteResult
from model import (
    CalibratedConfidenceScorer,
    ModelOutputError,
    NeedleAdapter,
    SequenceLogprobScorer,
    calibrator_from_dict,
    tool_call_to_dsl,
)
from model.tool_schema import TOOLS


def _escalation(reason: str, confidence: float = 0.5) -> RouteResult:
    return RouteResult(
        action=f"ESCALATE(reason={json.dumps(reason, ensure_ascii=False)})",
        confidence=confidence,
    )


class NeedleRouter:
    """Translate Needle function calls into validated local DSL actions."""

    def __init__(
        self,
        adapter: NeedleAdapter,
    ) -> None:
        self.adapter = adapter

    def route(self, text: str) -> RouteResult:
        try:
            prediction = self.adapter.predict(text)
            action = tool_call_to_dsl(prediction.call)
        except ModelOutputError as exc:
            return _escalation(f"malformed model output: {exc}")

        return RouteResult(
            action=action,
            confidence=(
                prediction.confidence
                if prediction.confidence is not None
                else 0.0
            ),
        )


def make_needle_router(
    *,
    checkpoint: str = "checkpoints/needle.pkl",
    confidence_fn=None,
    generate_fn=None,
    scored_generation: bool = False,
    tools: Sequence[Mapping[str, Any]] = TOOLS,
) -> NeedleRouter:
    """Construct the real router or an injected test version."""
    adapter = NeedleAdapter(
        tools,
        checkpoint,
        generate_fn=generate_fn,
        confidence_fn=confidence_fn,
        scored_generation=scored_generation,
    )
    return NeedleRouter(adapter)


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate Cactus Needle on the POC")
    parser.add_argument("--checkpoint", required=True, help="trusted Needle .pkl checkpoint")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--raw-uncalibrated",
        action="store_true",
        help="assign confidence=1 to inspect raw routing; not suitable for deployment",
    )
    mode.add_argument(
        "--calibration",
        type=str,
        help="JSON calibration artifact produced by model.calibrate",
    )
    args = parser.parse_args()

    if args.raw_uncalibrated:
        confidence_fn = lambda query, call, raw: 1.0
        scored_generation = False
        label = "Needle raw (constant confidence=1; UNCALIBRATED)"
    else:
        from pathlib import Path

        calibrator = calibrator_from_dict(
            json.loads(Path(args.calibration).read_text())
        )
        confidence_fn = CalibratedConfidenceScorer(
            SequenceLogprobScorer(),
            calibrator,
        )
        scored_generation = True
        label = "Needle calibrated"

    from eval_harness import evaluate, load_examples, print_report, run_predictions

    router = make_needle_router(
        checkpoint=args.checkpoint,
        confidence_fn=confidence_fn,
        scored_generation=scored_generation,
    )
    predictions = run_predictions(router, load_examples())
    print_report(label, evaluate(predictions))


if __name__ == "__main__":
    main()

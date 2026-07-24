"""Run raw and held-out-calibrated Needle on the Inbox Firewall scoreboard."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any

from eval_harness import (
    Prediction,
    Report,
    evaluate,
    load_examples,
    print_curve,
    print_report,
    risk_coverage,
    run_predictions,
)
from model_router import make_needle_router

from .calibrate import apply_calibrator, fit_prediction_calibrator
from .confidence import Calibrator, SequenceLogprobScorer


@dataclass(frozen=True)
class ExperimentResult:
    calibrator: Calibrator
    calibration_raw: Report
    calibration_fitted: Report
    test_raw: Report
    test_fitted: Report
    test_predictions: list[Prediction]


def run_experiment(
    router: Any,
    *,
    method: str,
) -> ExperimentResult:
    """Fit on calibration only, then apply unchanged to the quarantined test."""

    calibration_predictions = run_predictions(
        router,
        load_examples(split="calibration"),
    )
    calibrator = fit_prediction_calibrator(
        calibration_predictions,
        method=method,
    )
    calibrated_calibration = apply_calibrator(
        calibration_predictions,
        calibrator,
    )

    test_predictions = run_predictions(
        router,
        load_examples(split="test"),
    )
    calibrated_test = apply_calibrator(
        test_predictions,
        calibrator,
    )
    return ExperimentResult(
        calibrator=calibrator,
        calibration_raw=evaluate(calibration_predictions),
        calibration_fitted=evaluate(calibrated_calibration),
        test_raw=evaluate(test_predictions),
        test_fitted=evaluate(calibrated_test),
        test_predictions=calibrated_test,
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fit Needle confidence on calibration, evaluate on test",
    )
    parser.add_argument("--checkpoint", required=True)
    parser.add_argument(
        "--method",
        choices=("isotonic", "temperature"),
        default="isotonic",
    )
    parser.add_argument(
        "--artifact",
        type=Path,
        required=True,
    )
    args = parser.parse_args()

    router = make_needle_router(
        checkpoint=args.checkpoint,
        confidence_fn=SequenceLogprobScorer(),
        scored_generation=True,
    )
    result = run_experiment(router, method=args.method)
    args.artifact.parent.mkdir(parents=True, exist_ok=True)
    args.artifact.write_text(
        json.dumps(
            result.calibrator.to_dict(),
            indent=2,
            sort_keys=True,
        )
        + "\n"
    )

    print_report("Needle calibration split (raw)", result.calibration_raw)
    print_report(
        "Needle calibration split (fitted)",
        result.calibration_fitted,
    )
    print_report("Needle test (raw confidence)", result.test_raw)
    print_report("Needle test (held-out calibrated)", result.test_fitted)
    print_curve(
        "Needle held-out calibrated",
        risk_coverage(result.test_predictions),
    )
    print(f"\nwrote calibration artifact to {args.artifact}")


if __name__ == "__main__":
    main()

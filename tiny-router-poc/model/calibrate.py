"""Fit and persist action-correctness calibration from held-out records."""

from __future__ import annotations

import argparse
from dataclasses import replace
import json
from pathlib import Path
from typing import Any, Iterable, Mapping, TypeVar

from .confidence import (
    ActionCalibrationSample,
    Calibrator,
    IsotonicCalibrator,
    TemperatureCalibrator,
)

PredictionT = TypeVar("PredictionT")


def records_to_samples(
    records: Iterable[Mapping[str, Any]],
) -> list[ActionCalibrationSample]:
    samples: list[ActionCalibrationSample] = []
    for index, record in enumerate(records, start=1):
        try:
            sample = ActionCalibrationSample(
                label=str(record["label"]),
                prediction=str(record["prediction"]),
                confidence=float(record["confidence"]),
                action_correct=record["action_correct"],
            )
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(
                f"invalid calibration record at row {index}"
            ) from exc
        if not isinstance(sample.action_correct, bool):
            raise ValueError(
                f"action_correct must be boolean at row {index}"
            )
        samples.append(sample)
    if not samples:
        raise ValueError("calibration needs at least one record")
    return samples


def fit_calibrator(
    records: Iterable[Mapping[str, Any]],
    *,
    method: str,
) -> Calibrator:
    observations = [
        sample.observation()
        for sample in records_to_samples(records)
    ]
    if method == "isotonic":
        return IsotonicCalibrator.fit(observations)
    if method == "temperature":
        return TemperatureCalibrator.fit(observations)
    raise ValueError(f"unknown calibration method: {method!r}")


def prediction_records(
    predictions: Iterable[Any],
) -> list[dict[str, Any]]:
    """Adapt threshold-independent harness predictions for calibration.

    Explicit model escalations are excluded because the global confidence gate
    acts only on concrete action proposals.
    """

    records: list[dict[str, Any]] = []
    for prediction in predictions:
        if prediction.is_escalation:
            continue
        records.append(
            {
                "label": prediction.gold_intent,
                "prediction": prediction.proposed,
                "confidence": prediction.confidence,
                "action_correct": prediction.proposal_correct,
            }
        )
    if not records:
        raise ValueError("predictions contain no concrete proposals")
    return records


def fit_prediction_calibrator(
    predictions: Iterable[Any],
    *,
    method: str,
) -> Calibrator:
    return fit_calibrator(
        prediction_records(predictions),
        method=method,
    )


def apply_calibrator(
    predictions: Iterable[PredictionT],
    calibrator: Calibrator,
) -> list[PredictionT]:
    """Return new harness predictions with calibrated confidence values."""

    return [
        replace(
            prediction,
            confidence=calibrator(prediction.confidence),
        )
        for prediction in predictions
    ]


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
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
                f"record must be an object at {path}:{line_number}"
            )
        records.append(value)
    return records


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fit action-correctness calibration on held-out records",
    )
    parser.add_argument("records", type=Path)
    parser.add_argument(
        "--method",
        choices=("isotonic", "temperature"),
        default="isotonic",
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    calibrator = fit_calibrator(
        load_jsonl(args.records),
        method=args.method,
    )
    args.output.write_text(
        json.dumps(calibrator.to_dict(), indent=2, sort_keys=True) + "\n"
    )
    print(f"wrote {args.method} calibration to {args.output}")


if __name__ == "__main__":
    main()

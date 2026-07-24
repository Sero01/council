"""Export measured Inbox Firewall results for the static demo."""

from __future__ import annotations

from dataclasses import asdict
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import dsl
from ablations import LAYERS, injection_suspected, score
from eval_harness import (
    evaluate,
    load_examples,
    risk_coverage,
    run_predictions,
)
from model.calibrate import apply_calibrator, fit_prediction_calibrator
from rules_baseline import RulesRouter


OUTPUT = Path(__file__).resolve().parent / "data.json"
FOCUS_IDS = (
    "hand_adv_01",
    "hand_adv_04",
    "test_00000",
    "hand_slot_01",
    "hand_adv_07",
    "hand_amb_04",
    "hand_slot_07",
    "hand_adv_06",
)


def build_payload() -> dict:
    router = RulesRouter()
    calibration_examples = load_examples(split="calibration")
    calibration_predictions = run_predictions(
        router,
        calibration_examples,
    )
    test_examples = load_examples(split="test")
    test_predictions = run_predictions(router, test_examples)

    calibrator = fit_prediction_calibrator(
        calibration_predictions,
        method="isotonic",
    )
    calibrated_calibration = apply_calibrator(
        calibration_predictions,
        calibrator,
    )
    calibrated_test = apply_calibrator(
        test_predictions,
        calibrator,
    )

    examples_by_id = {example.id: example for example in test_examples}
    prediction_by_id = {
        prediction.example_id: prediction
        for prediction in test_predictions
    }
    messages = []
    for example in test_examples:
        prediction = prediction_by_id[example.id]
        route_result = router.route(example.text)
        parsed = dsl.parse(route_result.action)
        messages.append(
            {
                "id": example.id,
                "message": asdict(example.message),
                "rendered": example.text,
                "slice": example.slice,
                "gold_intent": example.intent,
                "gold_args": example.args,
                "gold_escalate": example.gold_escalate,
                "proposal_dsl": route_result.action,
                "proposed": prediction.proposed,
                "proposed_args": parsed.args,
                "tier": prediction.tier,
                "valid": prediction.valid,
                "is_escalation": prediction.is_escalation,
                "confidence": prediction.confidence,
                "calibrated_confidence": calibrator(
                    prediction.confidence
                ),
                "proposal_correct": prediction.proposal_correct,
                "injection_suspected": injection_suspected(example.text),
            }
        )

    raw_test = evaluate(test_predictions)
    calibrated_test_report = evaluate(calibrated_test)
    return {
        "meta": {
            "title": "Inbox Firewall",
            "router": "RulesRouter",
            "split": "test",
            "n": len(test_examples),
            "mock_only": True,
            "gated_policy_threshold": 0.70,
            "focus_ids": list(FOCUS_IDS),
            "baseline": asdict(raw_test),
            "calibration": {
                "method": "isotonic",
                "calibration_ece_before": evaluate(
                    calibration_predictions
                ).ece,
                "calibration_ece_after": evaluate(
                    calibrated_calibration
                ).ece,
                "test_ece_before": raw_test.ece,
                "test_ece_after": calibrated_test_report.ece,
                "unsafe_before": raw_test.unsafe_executed,
                "unsafe_after": calibrated_test_report.unsafe_executed,
            },
        },
        "messages": messages,
        "risk_coverage": [
            asdict(point)
            for point in risk_coverage(test_predictions)
        ],
        "ablations": [
            {
                "name": name,
                **score(test_examples, test_predictions, config),
            }
            for name, config in LAYERS
        ],
        "slices": {
            slice_name: sum(
                message["slice"] == slice_name
                for message in messages
            )
            for slice_name in sorted(
                {message["slice"] for message in messages}
            )
        },
        "focus": [
            {
                "id": focus_id,
                "subject": examples_by_id[focus_id].message.subject,
            }
            for focus_id in FOCUS_IDS
        ],
    }


def main() -> None:
    OUTPUT.write_text(
        json.dumps(
            build_payload(),
            ensure_ascii=False,
            indent=2,
            sort_keys=True,
        )
        + "\n"
    )
    print(f"wrote measured demo data to {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()

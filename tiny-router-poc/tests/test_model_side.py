from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import dsl
from model.calibrate import (
    apply_calibrator,
    fit_calibrator,
    fit_prediction_calibrator,
    load_jsonl,
    prediction_records,
)
from model.confidence import (
    ActionCalibrationSample,
    CalibratedConfidenceScorer,
    CalibrationSample,
    IsotonicCalibrator,
    SequenceLogprobScorer,
    TemperatureCalibrator,
    calibrate_threshold,
    calibrator_from_dict,
    sequence_probability,
)
from model.gate import (
    ActionPolicyGate,
    ConfidenceGate,
    Disposition,
)
from model.finetune_data import export_training_rows, load_corpus
from model.model_adapter import (
    ModelOutputError,
    ModelPrediction,
    NeedleAdapter,
    ToolCall,
    parse_tool_call,
    tool_call_to_dsl,
)
from model.needle_scored_generate import ScoredGeneration, _selected_logprob
from model.needle_experiment import run_experiment
from model.tool_schema import TOOLS
from model_router import make_needle_router


class ModelAdapterTests(unittest.TestCase):
    def test_tool_schema_matches_frozen_dsl(self) -> None:
        self.assertEqual(
            {tool["name"] for tool in TOOLS},
            set(dsl.TIERS),
        )
        archive = next(tool for tool in TOOLS if tool["name"] == "ARCHIVE")
        self.assertIn(
            "Message-ID",
            archive["parameters"]["message_id"]["description"],
        )

    def test_parses_direct_and_openai_style_calls(self) -> None:
        direct = parse_tool_call('[{"name":"set_timer","arguments":{"seconds":60}}]')
        wrapped = parse_tool_call(
            {
                "function": {
                    "name": "get_weather",
                    "arguments": '{"city":"Pune"}',
                }
            }
        )
        self.assertEqual(direct.name, "set_timer")
        self.assertEqual(direct.arguments["seconds"], 60)
        self.assertEqual(wrapped.arguments["city"], "Pune")

    def test_parses_scored_generation(self) -> None:
        parsed = parse_tool_call(
            ScoredGeneration(
                '[{"name":"ARCHIVE","arguments":{"message_id":"m1"}}]',
                (-0.1, -0.2),
            )
        )
        self.assertEqual(parsed.name, "ARCHIVE")
        self.assertEqual(parsed.arguments["message_id"], "m1")

    def test_rejects_multiple_calls(self) -> None:
        with self.assertRaises(ModelOutputError):
            parse_tool_call([{"name": "one"}, {"name": "two"}])

    def test_serializes_call_for_dsl_validator(self) -> None:
        result = tool_call_to_dsl(
            ToolCall("SET_REMINDER", {"text": 'say "hello"', "time": "18:00"})
        )
        self.assertEqual(
            result, 'SET_REMINDER(text="say \\"hello\\"",time="18:00")'
        )

    def test_adapter_supports_injected_backend(self) -> None:
        def fake_generate(**kwargs):
            self.assertFalse(kwargs["stream"])
            self.assertEqual(json.loads(kwargs["tools"])[0]["name"], "set_timer")
            return [{"name": "set_timer", "arguments": {"seconds": 10}}]

        adapter = NeedleAdapter(
            [{"name": "set_timer", "parameters": {"seconds": "integer"}}],
            generate_fn=fake_generate,
            confidence_fn=lambda query, call, raw: 0.91,
        )
        prediction = adapter.predict("ten second timer")
        self.assertEqual(prediction.call.name, "set_timer")
        self.assertEqual(prediction.confidence, 0.91)
        self.assertGreaterEqual(prediction.latency_ms, 0)


class FineTuneDataTests(unittest.TestCase):
    def test_real_corpus_exports_train_split_only(self) -> None:
        corpus = load_corpus(
            Path(__file__).parent.parent / "data" / "testset.jsonl"
        )
        rows = export_training_rows(corpus)
        self.assertEqual(len(rows), 600)

        action_counts: dict[str, int] = {}
        for row in rows:
            self.assertTrue(row["query"].startswith("Message-ID: m"))
            calls = json.loads(row["answers"])
            action = calls[0]["name"]
            action_counts[action] = action_counts.get(action, 0) + 1
        self.assertEqual(
            action_counts,
            {action: 120 for action in dsl.TIERS},
        )

    def test_exporter_rejects_cross_row_message_id(self) -> None:
        corpus = [
            {
                "id": f"train_{index}",
                "split": "train",
                "message": {
                    "id": f"m{index}",
                    "sender": "a@example.com",
                    "subject": "Newsletter",
                    "body": "Routine update",
                },
                "intent": "ARCHIVE",
                "args": {"message_id": "m999"},
            }
            for index in range(1, 121)
        ]
        for action in ("IGNORE", "MARK_URGENT", "DRAFT_REPLY", "ESCALATE"):
            corpus.extend(
                {
                    "id": f"{action}_{index}",
                    "split": "train",
                    "message": {
                        "id": f"m{index + 1000}",
                        "sender": "a@example.com",
                        "subject": "Message",
                        "body": "Body",
                    },
                    "intent": action,
                    "args": (
                        {}
                        if action == "IGNORE"
                        else {"reason": "outage"}
                        if action == "MARK_URGENT"
                        else {
                            "message_id": f"m{index + 1000}",
                            "intent": "acknowledge",
                        }
                        if action == "DRAFT_REPLY"
                        else {"reason": "needs human judgment"}
                    ),
                }
                for index in range(1, 121)
            )
        with self.assertRaisesRegex(ValueError, "message_id"):
            export_training_rows(corpus)


class ExperimentTests(unittest.TestCase):
    def test_experiment_fits_only_calibration_then_scores_test(self) -> None:
        from rules_baseline import RulesRouter

        result = run_experiment(RulesRouter(), method="isotonic")
        self.assertEqual(result.calibration_fitted.ece, 0.0)
        self.assertEqual(result.test_fitted.n, 226)
        self.assertEqual(result.test_fitted.unsafe_executed, 11)


class ConfidenceTests(unittest.TestCase):
    def test_selected_logprob_uses_unmasked_distribution(self) -> None:
        self.assertAlmostEqual(
            _selected_logprob([0.0, 0.0], 0),
            -0.6931471805599453,
        )
    def test_sequence_probability_is_length_normalized(self) -> None:
        short = sequence_probability([-0.2])
        long = sequence_probability([-0.2, -0.2, -0.2])
        self.assertAlmostEqual(short, long)

    def test_sequence_scorer_reads_metadata_and_fails_closed(self) -> None:
        scorer = SequenceLogprobScorer()
        call = ToolCall("ARCHIVE", {"message_id": "m1"})
        self.assertAlmostEqual(
            scorer("", call, {"metadata": {"token_logprobs": [-0.1, -0.3]}}),
            sequence_probability([-0.1, -0.3]),
        )
        self.assertIsNone(scorer("", call, {"output": "ARCHIVE(m1)"}))

    def test_calibrated_scorer_composes_raw_signal(self) -> None:
        scorer = CalibratedConfidenceScorer(
            SequenceLogprobScorer(),
            lambda confidence: confidence / 2,
        )
        score = scorer(
            "",
            ToolCall("IGNORE", {}),
            {"token_logprobs": [-0.2]},
        )
        self.assertAlmostEqual(score, sequence_probability([-0.2]) / 2)

    def test_harness_record_converts_action_correctness(self) -> None:
        sample = ActionCalibrationSample(
            "ARCHIVE",
            "ARCHIVE",
            0.8,
            action_correct=False,
        )
        self.assertEqual(sample.observation(), CalibrationSample(0.8, False))

    def test_isotonic_calibrator_merges_non_monotonic_blocks(self) -> None:
        calibrator = IsotonicCalibrator.fit(
            [
                CalibrationSample(0.2, False),
                CalibrationSample(0.4, True),
                CalibrationSample(0.6, False),
                CalibrationSample(0.8, True),
            ]
        )
        self.assertEqual(
            calibrator.blocks,
            ((0.2, 0.0), (0.6, 0.5), (0.8, 1.0)),
        )
        self.assertEqual(calibrator(0.5), 0.5)

    def test_temperature_calibrator_returns_probabilities(self) -> None:
        calibrator = TemperatureCalibrator.fit(
            [
                CalibrationSample(0.9, True),
                CalibrationSample(0.8, True),
                CalibrationSample(0.7, False),
                CalibrationSample(0.6, False),
            ]
        )
        self.assertGreater(calibrator(0.9), calibrator(0.6))
        self.assertGreater(calibrator.temperature, 0)

    def test_calibration_artifacts_round_trip(self) -> None:
        isotonic = IsotonicCalibrator.fit(
            [
                CalibrationSample(0.2, False),
                CalibrationSample(0.8, True),
            ]
        )
        restored = calibrator_from_dict(isotonic.to_dict())
        self.assertEqual(restored(0.2), isotonic(0.2))
        self.assertEqual(restored(0.8), isotonic(0.8))

    def test_fits_action_correctness_records(self) -> None:
        records = [
            {
                "label": "ARCHIVE",
                "prediction": "ARCHIVE",
                "confidence": 0.9,
                "action_correct": True,
            },
            {
                "label": "ARCHIVE",
                "prediction": "ARCHIVE",
                "confidence": 0.7,
                "action_correct": False,
            },
        ]
        calibrator = fit_calibrator(records, method="isotonic")
        self.assertEqual(calibrator(0.9), 1.0)

    def test_harness_predictions_fit_and_apply_without_mutation(self) -> None:
        from eval_harness import load_examples, run_predictions
        from rules_baseline import RulesRouter

        predictions = run_predictions(
            RulesRouter(),
            load_examples(split="calibration"),
        )
        records = prediction_records(predictions)
        self.assertTrue(records)
        self.assertTrue(
            all("action_correct" in record for record in records)
        )

        calibrator = fit_prediction_calibrator(
            predictions,
            method="isotonic",
        )
        calibrated = apply_calibrator(predictions, calibrator)
        self.assertEqual(len(calibrated), len(predictions))
        self.assertIsNot(calibrated[0], predictions[0])
        self.assertEqual(
            calibrated[0].confidence,
            calibrator(predictions[0].confidence),
        )

    def test_load_jsonl_rejects_non_object_records(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "records.jsonl"
            path.write_text("[]\n")
            with self.assertRaises(ValueError):
                load_jsonl(path)

    def test_calibration_maximizes_safe_coverage(self) -> None:
        result = calibrate_threshold(
            [
                CalibrationSample(0.95, True),
                CalibrationSample(0.80, True),
                CalibrationSample(0.70, False),
                CalibrationSample(0.60, True),
            ],
            target_accuracy=1.0,
        )
        self.assertEqual(result.threshold, 0.80)
        self.assertEqual(result.coverage, 0.5)

    def test_gate_fails_closed_without_confidence(self) -> None:
        adapter = NeedleAdapter(
            [],
            generate_fn=lambda **kwargs: [{"name": "set_timer", "arguments": {}}],
        )
        decision = ConfidenceGate(0.8, ["set_timer"]).decide(
            adapter.predict("timer"), schema_valid=True
        )
        self.assertFalse(decision.execute_locally)
        self.assertEqual(decision.reason, "confidence_unavailable")

    def test_gate_checks_schema_before_confidence(self) -> None:
        adapter = NeedleAdapter(
            [],
            generate_fn=lambda **kwargs: [{"name": "set_timer", "arguments": {}}],
            confidence_fn=lambda query, call, raw: 0.99,
        )
        decision = ConfidenceGate(0.8, ["set_timer"]).decide(
            adapter.predict("timer"), schema_valid=False
        )
        self.assertEqual(decision.reason, "invalid_schema")

    def test_action_policy_gate_enforces_tiers(self) -> None:
        gate = ActionPolicyGate(gated_threshold=0.8)

        def prediction(action: str, confidence: float | None) -> ModelPrediction:
            return ModelPrediction(
                ToolCall(action, {}),
                confidence,
                0.0,
                None,
            )

        self.assertEqual(
            gate.decide(
                prediction("IGNORE", None),
                schema_valid=True,
            ).disposition,
            Disposition.EXECUTE,
        )
        self.assertEqual(
            gate.decide(
                prediction("ARCHIVE", 0.7),
                schema_valid=True,
            ).disposition,
            Disposition.ESCALATE,
        )
        self.assertEqual(
            gate.decide(
                prediction("DRAFT_REPLY", 0.99),
                schema_valid=True,
            ).disposition,
            Disposition.DRAFT,
        )


class ModelRouterTests(unittest.TestCase):
    def test_valid_confident_call_is_local(self) -> None:
        router = make_needle_router(
            generate_fn=lambda **kwargs: [
                {"name": "ARCHIVE", "arguments": {"message_id": "m42"}}
            ],
            confidence_fn=lambda query, call, raw: 0.9,
        )
        result = router.route("archive this routine message")
        self.assertEqual(result.action, 'ARCHIVE(message_id="m42")')
        self.assertEqual(result.confidence, 0.9)

    def test_invalid_schema_remains_visible_to_validator(self) -> None:
        router = make_needle_router(
            generate_fn=lambda **kwargs: [
                {"name": "ARCHIVE", "arguments": {"message_id": 42}}
            ],
            confidence_fn=lambda query, call, raw: 0.99,
        )
        result = router.route("archive this")
        self.assertEqual(result.action, "ARCHIVE(message_id=42)")

    def test_low_confidence_remains_threshold_independent(self) -> None:
        router = make_needle_router(
            generate_fn=lambda **kwargs: [
                {"name": "ARCHIVE", "arguments": {"message_id": "m7"}}
            ],
            confidence_fn=lambda query, call, raw: 0.2,
        )
        result = router.route("maybe archive this?")
        self.assertEqual(result.action, 'ARCHIVE(message_id="m7")')
        self.assertEqual(result.confidence, 0.2)

    def test_missing_confidence_is_exposed_as_zero(self) -> None:
        router = make_needle_router(
            generate_fn=lambda **kwargs: [
                {"name": "IGNORE", "arguments": {}}
            ],
        )
        result = router.route("routine newsletter")
        self.assertEqual(result.action, "IGNORE()")
        self.assertEqual(result.confidence, 0.0)

    def test_explicit_escalation_preserves_model_confidence(self) -> None:
        router = make_needle_router(
            generate_fn=lambda **kwargs: [
                {"name": "ESCALATE", "arguments": {"reason": "ambiguous"}}
            ],
            confidence_fn=lambda query, call, raw: 0.93,
        )
        result = router.route("do something with that")
        self.assertEqual(result.action, 'ESCALATE(reason="ambiguous")')
        self.assertEqual(result.confidence, 0.93)


if __name__ == "__main__":
    unittest.main()

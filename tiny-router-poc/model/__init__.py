"""Needle integration and calibrated escalation gate."""

from .confidence import (
    ActionCalibrationSample,
    CalibratedConfidenceScorer,
    CalibrationResult,
    CalibrationSample,
    IsotonicCalibrator,
    SequenceLogprobScorer,
    TemperatureCalibrator,
    calibrate_threshold,
    calibrator_from_dict,
    extract_token_logprobs,
    sequence_probability,
)
from .gate import (
    ActionPolicyGate,
    ConfidenceGate,
    Disposition,
    GateDecision,
    PolicyDecision,
    PolicyTier,
)
from .model_adapter import (
    ModelOutputError,
    ModelPrediction,
    NeedleAdapter,
    ToolCall,
    parse_tool_call,
    tool_call_to_dsl,
)
from .needle_scored_generate import ScoredGeneration

__all__ = [
    "ActionCalibrationSample",
    "ActionPolicyGate",
    "CalibratedConfidenceScorer",
    "CalibrationResult",
    "CalibrationSample",
    "ConfidenceGate",
    "Disposition",
    "GateDecision",
    "IsotonicCalibrator",
    "ModelOutputError",
    "ModelPrediction",
    "NeedleAdapter",
    "PolicyDecision",
    "PolicyTier",
    "SequenceLogprobScorer",
    "ScoredGeneration",
    "TemperatureCalibrator",
    "ToolCall",
    "calibrate_threshold",
    "calibrator_from_dict",
    "extract_token_logprobs",
    "parse_tool_call",
    "sequence_probability",
    "tool_call_to_dsl",
]

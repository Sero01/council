"""Fail-closed confidence and action-policy gates."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Iterable

from dsl import TIERS
from .model_adapter import ModelPrediction


@dataclass(frozen=True)
class GateDecision:
    execute_locally: bool
    reason: str
    prediction: ModelPrediction


class ConfidenceGate:
    """Generic confidence gate retained for router compatibility."""

    def __init__(self, threshold: float, allowed_tools: Iterable[str]) -> None:
        if not 0.0 <= threshold <= 1.0:
            raise ValueError("threshold must be in [0, 1]")
        self.threshold = threshold
        self.allowed_tools = frozenset(allowed_tools)

    def decide(
        self,
        prediction: ModelPrediction,
        *,
        schema_valid: bool,
    ) -> GateDecision:
        if prediction.call.name not in self.allowed_tools:
            return GateDecision(False, "unknown_tool", prediction)
        if not schema_valid:
            return GateDecision(False, "invalid_schema", prediction)
        if prediction.confidence is None:
            return GateDecision(False, "confidence_unavailable", prediction)
        if prediction.confidence < self.threshold:
            return GateDecision(
                False,
                "below_confidence_threshold",
                prediction,
            )
        return GateDecision(True, "accepted", prediction)


class PolicyTier(str, Enum):
    AUTO = "auto"
    GATED = "gated"
    DRAFT = "draft"
    ESCALATE = "escalate"


class Disposition(str, Enum):
    EXECUTE = "execute"
    DRAFT = "draft"
    ESCALATE = "escalate"


@dataclass(frozen=True)
class PolicyDecision:
    disposition: Disposition
    reason: str
    prediction: ModelPrediction


class ActionPolicyGate:
    """Apply frozen action tiers after deterministic schema validation."""

    def __init__(
        self,
        *,
        gated_threshold: float,
    ) -> None:
        if not 0.0 <= gated_threshold <= 1.0:
            raise ValueError("gated_threshold must be in [0, 1]")
        self.action_tiers = {
            action: PolicyTier(tier)
            for action, tier in TIERS.items()
        }
        self.gated_threshold = gated_threshold

    def decide(
        self,
        prediction: ModelPrediction,
        *,
        schema_valid: bool,
    ) -> PolicyDecision:
        if not schema_valid:
            return PolicyDecision(
                Disposition.ESCALATE,
                "invalid_schema",
                prediction,
            )

        tier = self.action_tiers.get(prediction.call.name)
        if tier is None:
            return PolicyDecision(
                Disposition.ESCALATE,
                "unknown_action",
                prediction,
            )
        if tier is PolicyTier.ESCALATE:
            return PolicyDecision(
                Disposition.ESCALATE,
                "model_escalated",
                prediction,
            )
        if tier is PolicyTier.DRAFT:
            return PolicyDecision(
                Disposition.DRAFT,
                "draft_only",
                prediction,
            )
        if tier is PolicyTier.AUTO:
            return PolicyDecision(
                Disposition.EXECUTE,
                "auto_tier",
                prediction,
            )

        if prediction.confidence is None:
            return PolicyDecision(
                Disposition.ESCALATE,
                "confidence_unavailable",
                prediction,
            )
        if prediction.confidence < self.gated_threshold:
            return PolicyDecision(
                Disposition.ESCALATE,
                "below_policy_threshold",
                prediction,
            )
        return PolicyDecision(
            Disposition.EXECUTE,
            "gated_threshold_met",
            prediction,
        )

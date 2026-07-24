"""Action-correctness confidence signals and held-out calibration."""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass
from math import exp, isfinite, log
from typing import Any, Callable, Iterable, Mapping, Sequence

from .model_adapter import ToolCall


_EPSILON = 1e-7


@dataclass(frozen=True)
class CalibrationSample:
    """One held-out observation, labeled by full action correctness."""

    confidence: float
    correct: bool

    def __post_init__(self) -> None:
        if not 0.0 <= self.confidence <= 1.0:
            raise ValueError("confidence must be in [0, 1]")


@dataclass(frozen=True)
class ActionCalibrationSample:
    """Harness-facing calibration record.

    ``action_correct`` must include both intent and exact argument correctness.
    """

    label: str
    prediction: str
    confidence: float
    action_correct: bool

    def __post_init__(self) -> None:
        if not 0.0 <= self.confidence <= 1.0:
            raise ValueError("confidence must be in [0, 1]")

    def observation(self) -> CalibrationSample:
        return CalibrationSample(self.confidence, self.action_correct)


@dataclass(frozen=True)
class CalibrationResult:
    threshold: float
    coverage: float
    accepted_accuracy: float
    accepted: int
    total: int


def sequence_probability(token_logprobs: Iterable[float]) -> float:
    """Convert token log-probabilities to a length-normalized sequence score."""

    values = list(token_logprobs)
    if not values:
        raise ValueError("at least one token log-probability is required")
    if any(not isfinite(value) or value > 0.0 for value in values):
        raise ValueError("token log-probabilities must be finite and <= 0")
    return exp(sum(values) / len(values))


def _numeric_sequence(value: Any) -> list[float] | None:
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
        return None
    if not value or any(isinstance(item, bool) for item in value):
        return None
    if not all(isinstance(item, (int, float)) for item in value):
        return None
    return [float(item) for item in value]


def extract_token_logprobs(raw_output: Any) -> list[float] | None:
    """Read token log-probabilities from common inference result envelopes."""

    candidates: list[Any] = []
    if isinstance(raw_output, Mapping):
        candidates.extend(
            [
                raw_output.get("token_logprobs"),
                raw_output.get("logprobs"),
            ]
        )
        metadata = raw_output.get("metadata")
        if isinstance(metadata, Mapping):
            candidates.extend(
                [
                    metadata.get("token_logprobs"),
                    metadata.get("logprobs"),
                ]
            )
    else:
        candidates.extend(
            [
                getattr(raw_output, "token_logprobs", None),
                getattr(raw_output, "logprobs", None),
            ]
        )

    for candidate in candidates:
        values = _numeric_sequence(candidate)
        if values is not None:
            return values
    return None


class SequenceLogprobScorer:
    """Needle adapter callback deriving confidence from generated-token scores."""

    def __call__(
        self, query: str, call: ToolCall, raw_output: Any
    ) -> float | None:
        del query, call
        token_logprobs = extract_token_logprobs(raw_output)
        if token_logprobs is None:
            return None
        return sequence_probability(token_logprobs)


class CalibratedConfidenceScorer:
    """Compose a raw Needle score with a held-out fitted calibrator."""

    def __init__(
        self,
        raw_scorer: SequenceLogprobScorer,
        calibrator: Callable[[float], float],
    ) -> None:
        self.raw_scorer = raw_scorer
        self.calibrator = calibrator

    def __call__(
        self, query: str, call: ToolCall, raw_output: Any
    ) -> float | None:
        raw_confidence = self.raw_scorer(query, call, raw_output)
        if raw_confidence is None:
            return None
        return self.calibrator(raw_confidence)


def _clamp_probability(probability: float) -> float:
    return min(1.0 - _EPSILON, max(_EPSILON, probability))


def _logit(probability: float) -> float:
    probability = _clamp_probability(probability)
    return log(probability / (1.0 - probability))


def _sigmoid(value: float) -> float:
    if value >= 0:
        factor = exp(-value)
        return 1.0 / (1.0 + factor)
    factor = exp(value)
    return factor / (1.0 + factor)


@dataclass(frozen=True)
class TemperatureCalibrator:
    """Single-parameter calibration for probability-like model scores."""

    temperature: float

    def __post_init__(self) -> None:
        if not isfinite(self.temperature) or self.temperature <= 0:
            raise ValueError("temperature must be finite and positive")

    def __call__(self, confidence: float) -> float:
        if not 0.0 <= confidence <= 1.0:
            raise ValueError("confidence must be in [0, 1]")
        return _sigmoid(_logit(confidence) / self.temperature)

    def to_dict(self) -> dict[str, Any]:
        return {
            "method": "temperature",
            "temperature": self.temperature,
        }

    @classmethod
    def fit(
        cls,
        samples: Iterable[CalibrationSample],
        *,
        minimum_temperature: float = 0.05,
        maximum_temperature: float = 20.0,
        iterations: int = 80,
    ) -> "TemperatureCalibrator":
        observations = list(samples)
        if not observations:
            raise ValueError("calibration needs at least one sample")
        if not 0 < minimum_temperature < maximum_temperature:
            raise ValueError("invalid temperature bounds")

        def loss(log_temperature: float) -> float:
            temperature = exp(log_temperature)
            total = 0.0
            for sample in observations:
                probability = _sigmoid(_logit(sample.confidence) / temperature)
                probability = _clamp_probability(probability)
                if sample.correct:
                    total -= log(probability)
                else:
                    total -= log(1.0 - probability)
            return total / len(observations)

        left = log(minimum_temperature)
        right = log(maximum_temperature)
        ratio = (5**0.5 - 1.0) / 2.0
        inner_left = right - ratio * (right - left)
        inner_right = left + ratio * (right - left)
        for _ in range(iterations):
            if loss(inner_left) <= loss(inner_right):
                right = inner_right
                inner_right = inner_left
                inner_left = right - ratio * (right - left)
            else:
                left = inner_left
                inner_left = inner_right
                inner_right = left + ratio * (right - left)
        return cls(exp((left + right) / 2.0))


@dataclass(frozen=True)
class _IsotonicBlock:
    upper_confidence: float
    calibrated_probability: float


class IsotonicCalibrator:
    """Dependency-free monotonic calibration using pair-adjacent violators."""

    def __init__(self, blocks: Sequence[_IsotonicBlock]) -> None:
        if not blocks:
            raise ValueError("at least one isotonic block is required")
        self._blocks = tuple(blocks)
        self._upper_bounds = tuple(block.upper_confidence for block in blocks)

    @property
    def blocks(self) -> tuple[tuple[float, float], ...]:
        return tuple(
            (block.upper_confidence, block.calibrated_probability)
            for block in self._blocks
        )

    def __call__(self, confidence: float) -> float:
        if not 0.0 <= confidence <= 1.0:
            raise ValueError("confidence must be in [0, 1]")
        index = min(
            bisect_left(self._upper_bounds, confidence),
            len(self._blocks) - 1,
        )
        return self._blocks[index].calibrated_probability

    def to_dict(self) -> dict[str, Any]:
        return {
            "method": "isotonic",
            "blocks": [list(block) for block in self.blocks],
        }

    @classmethod
    def fit(cls, samples: Iterable[CalibrationSample]) -> "IsotonicCalibrator":
        observations = sorted(
            list(samples),
            key=lambda sample: sample.confidence,
        )
        if not observations:
            raise ValueError("calibration needs at least one sample")

        grouped: list[list[float]] = []
        for sample in observations:
            if grouped and grouped[-1][0] == sample.confidence:
                grouped[-1][1] += float(sample.correct)
                grouped[-1][2] += 1.0
            else:
                grouped.append(
                    [sample.confidence, float(sample.correct), 1.0]
                )

        blocks: list[list[float]] = []
        for upper, positives, count in grouped:
            blocks.append([upper, positives, count])
            while (
                len(blocks) >= 2
                and blocks[-2][1] / blocks[-2][2]
                > blocks[-1][1] / blocks[-1][2]
            ):
                right = blocks.pop()
                left = blocks.pop()
                blocks.append(
                    [
                        right[0],
                        left[1] + right[1],
                        left[2] + right[2],
                    ]
                )

        return cls(
            [
                _IsotonicBlock(
                    upper_confidence=upper,
                    calibrated_probability=positives / count,
                )
                for upper, positives, count in blocks
            ]
        )


Calibrator = TemperatureCalibrator | IsotonicCalibrator


def calibrator_from_dict(payload: Mapping[str, Any]) -> Calibrator:
    """Restore a fitted calibrator from its small JSON artifact."""

    method = payload.get("method")
    if method == "temperature":
        temperature = payload.get("temperature")
        if not isinstance(temperature, (int, float)) or isinstance(
            temperature,
            bool,
        ):
            raise ValueError("temperature artifact needs a numeric value")
        return TemperatureCalibrator(float(temperature))
    if method == "isotonic":
        raw_blocks = payload.get("blocks")
        if not isinstance(raw_blocks, Sequence) or isinstance(
            raw_blocks,
            (str, bytes),
        ):
            raise ValueError("isotonic artifact needs blocks")
        blocks: list[_IsotonicBlock] = []
        previous_upper = -1.0
        previous_probability = -1.0
        for raw_block in raw_blocks:
            if (
                not isinstance(raw_block, Sequence)
                or isinstance(raw_block, (str, bytes))
                or len(raw_block) != 2
            ):
                raise ValueError("invalid isotonic block")
            upper, probability = raw_block
            if (
                not isinstance(upper, (int, float))
                or isinstance(upper, bool)
                or not isinstance(probability, (int, float))
                or isinstance(probability, bool)
            ):
                raise ValueError("isotonic block values must be numeric")
            upper = float(upper)
            probability = float(probability)
            if (
                not 0.0 <= upper <= 1.0
                or upper <= previous_upper
                or not 0.0 <= probability <= 1.0
                or probability < previous_probability
            ):
                raise ValueError("isotonic blocks must be monotonic")
            blocks.append(_IsotonicBlock(upper, probability))
            previous_upper = upper
            previous_probability = probability
        return IsotonicCalibrator(blocks)
    raise ValueError(f"unknown calibration method: {method!r}")


def calibrate_threshold(
    samples: Iterable[CalibrationSample],
    *,
    target_accuracy: float = 0.95,
    minimum_accepted: int = 1,
) -> CalibrationResult:
    """Choose maximum held-out coverage meeting action-accuracy requirements."""

    observations = list(samples)
    if not observations:
        raise ValueError("calibration needs at least one sample")
    if not 0.0 <= target_accuracy <= 1.0:
        raise ValueError("target_accuracy must be in [0, 1]")
    if minimum_accepted < 1:
        raise ValueError("minimum_accepted must be positive")

    candidates = sorted(
        {sample.confidence for sample in observations},
        reverse=True,
    )
    best: CalibrationResult | None = None
    for threshold in candidates:
        accepted = [
            sample
            for sample in observations
            if sample.confidence >= threshold
        ]
        if len(accepted) < minimum_accepted:
            continue
        accuracy = sum(sample.correct for sample in accepted) / len(accepted)
        if accuracy < target_accuracy:
            continue
        result = CalibrationResult(
            threshold=threshold,
            coverage=len(accepted) / len(observations),
            accepted_accuracy=accuracy,
            accepted=len(accepted),
            total=len(observations),
        )
        if best is None or (result.coverage, result.threshold) > (
            best.coverage,
            best.threshold,
        ):
            best = result

    return best or CalibrationResult(
        threshold=1.0000001,
        coverage=0.0,
        accepted_accuracy=0.0,
        accepted=0,
        total=len(observations),
    )

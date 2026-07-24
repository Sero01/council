"""Thin, optional adapter around Cactus Needle's Python inference API.

The POC can be evaluated without installing JAX/Needle by injecting ``generate_fn``.
Installing the upstream project is only required for real model inference.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from time import perf_counter
from typing import Any, Callable, Mapping, Sequence


GenerateFn = Callable[..., Any]
ConfidenceFn = Callable[[str, "ToolCall", Any], float | None]


@dataclass(frozen=True)
class ToolCall:
    name: str
    arguments: Mapping[str, Any]


@dataclass(frozen=True)
class ModelPrediction:
    call: ToolCall
    confidence: float | None
    latency_ms: float
    raw_output: Any


class ModelOutputError(ValueError):
    """Raised when model output is not one unambiguous tool call."""


def tool_call_to_dsl(call: ToolCall) -> str:
    """Serialize a normalized call for the deterministic DSL parser."""

    def encode(value: Any) -> str:
        if isinstance(value, bool):
            raise ModelOutputError("DSL does not support boolean arguments")
        if isinstance(value, int):
            return str(value)
        if isinstance(value, str):
            return json.dumps(value, ensure_ascii=False)
        raise ModelOutputError(f"DSL does not support {type(value).__name__} arguments")

    args = ",".join(f"{key}={encode(value)}" for key, value in call.arguments.items())
    return f"{call.name}({args})"


def parse_tool_call(output: Any) -> ToolCall:
    """Normalize Needle's Python/JSON output into one tool call."""
    parsed = output
    scored_output = getattr(parsed, "output", None)
    if isinstance(scored_output, str):
        parsed = scored_output
    if isinstance(parsed, str):
        try:
            parsed = json.loads(parsed)
        except json.JSONDecodeError as exc:
            raise ModelOutputError("model output is not valid JSON") from exc

    if isinstance(parsed, Mapping):
        # Accept the OpenAI wrapper as well as Needle's direct call object.
        parsed = parsed.get("tool_calls", parsed)

    if isinstance(parsed, Sequence) and not isinstance(parsed, (str, bytes)):
        if len(parsed) != 1:
            raise ModelOutputError("expected exactly one tool call")
        parsed = parsed[0]

    if not isinstance(parsed, Mapping):
        raise ModelOutputError("tool call must be an object")

    function = parsed.get("function", parsed)
    if not isinstance(function, Mapping):
        raise ModelOutputError("tool call function must be an object")

    name = function.get("name")
    arguments = function.get("arguments", {})
    if isinstance(arguments, str):
        try:
            arguments = json.loads(arguments)
        except json.JSONDecodeError as exc:
            raise ModelOutputError("tool arguments are not valid JSON") from exc

    if not isinstance(name, str) or not name:
        raise ModelOutputError("tool call has no name")
    if not isinstance(arguments, Mapping):
        raise ModelOutputError("tool arguments must be an object")
    return ToolCall(name=name, arguments=dict(arguments))


class NeedleAdapter:
    """Lazy-loading adapter for the upstream ``needle`` package."""

    def __init__(
        self,
        tools: Sequence[Mapping[str, Any]],
        checkpoint: str | Path = "checkpoints/needle.pkl",
        *,
        generate_fn: GenerateFn | None = None,
        confidence_fn: ConfidenceFn | None = None,
        scored_generation: bool = False,
    ) -> None:
        self.tools = list(tools)
        self.checkpoint = str(checkpoint)
        self._generate = generate_fn
        self._confidence = confidence_fn
        self._scored_generation = scored_generation
        self._model: Any = None
        self._params: Any = None
        self._tokenizer: Any = None

    def _load(self) -> None:
        if self._generate is not None:
            return
        try:
            from needle import (  # type: ignore[import-not-found]
                SimpleAttentionNetwork,
                get_tokenizer,
                load_checkpoint,
            )
        except ImportError as exc:
            raise RuntimeError(
                "Needle is not installed; install the upstream cactus-compute/needle "
                "package or inject generate_fn for tests"
            ) from exc

        self._params, config = load_checkpoint(self.checkpoint)
        self._model = SimpleAttentionNetwork(config)
        self._tokenizer = get_tokenizer()
        if self._scored_generation:
            from .needle_scored_generate import generate_with_logprobs

            self._generate = generate_with_logprobs
        else:
            from needle import generate  # type: ignore[import-not-found]

            self._generate = generate

    def predict(self, query: str) -> ModelPrediction:
        self._load()
        assert self._generate is not None

        kwargs: dict[str, Any] = {
            "query": query,
            "tools": json.dumps(self.tools, separators=(",", ":")),
            "stream": False,
        }
        if self._model is not None:
            kwargs.update(
                model=self._model,
                params=self._params,
                tokenizer=self._tokenizer,
            )

        started = perf_counter()
        raw = self._generate(**kwargs)
        latency_ms = (perf_counter() - started) * 1000
        call = parse_tool_call(raw)
        confidence = self._confidence(query, call, raw) if self._confidence else None
        if confidence is not None and not 0.0 <= confidence <= 1.0:
            raise ValueError("confidence_fn must return a value in [0, 1]")
        return ModelPrediction(call, confidence, latency_ms, raw)

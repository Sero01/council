"""Needle generation variant that retains generated-token log-probabilities."""

from __future__ import annotations

from dataclasses import dataclass
from math import exp, isfinite, log
from typing import Any


@dataclass(frozen=True)
class ScoredGeneration:
    output: str
    token_logprobs: tuple[float, ...]


def _selected_logprob(logits: Any, token_id: int) -> float:
    values = [float(value) for value in logits]
    maximum = max(values)
    if not isfinite(maximum):
        raise ValueError("model logits contain no finite value")
    log_normalizer = maximum + log(
        sum(exp(value - maximum) for value in values if isfinite(value))
    )
    return values[token_id] - log_normalizer


def generate_with_logprobs(
    model,
    params,
    tokenizer,
    query,
    tools="[]",
    max_gen_len=None,
    max_enc_len=None,
    seed=0,
    stream=False,
    task_token_id=None,
    normalize=True,
    constrained=True,
) -> ScoredGeneration:
    """Mirror Needle's greedy decoder while preserving raw-model token scores.

    Needle's public ``generate`` currently returns decoded text only. This
    wrapper deliberately scores the chosen token against the unconstrained
    distribution, before grammar masking, so constraints cannot manufacture
    high confidence.
    """

    del seed, task_token_id
    if stream:
        raise ValueError("scored generation does not support streaming")

    import jax.numpy as jnp
    import numpy as np
    from needle.dataset.dataset import (
        DEFAULT_MAX_ENC_LEN,
        DEFAULT_MAX_GEN_LEN,
    )
    from needle.model import run as needle_run
    from needle.model.architecture import make_padding_mask

    max_gen_len = max_gen_len or DEFAULT_MAX_GEN_LEN
    max_enc_len = max_enc_len or DEFAULT_MAX_ENC_LEN

    name_map = {}
    if normalize:
        tools, name_map = needle_run.normalize_tools(tools)

    encoder_tokens = needle_run._build_encoder_input(
        tokenizer,
        query,
        tools,
        max_enc_len,
    )
    encoder_input = jnp.array([encoder_tokens])
    padding_id = tokenizer.pad_token_id
    eos_id = tokenizer.eos_token_id
    source_mask = make_padding_mask(encoder_input, padding_id)
    encoder_output, encoder_mask = model.apply(
        {"params": params},
        encoder_input,
        src_mask=source_mask,
        method="encode",
    )

    decoder_buffer = jnp.full(
        (1, max_gen_len),
        padding_id,
        dtype=jnp.int32,
    )
    decoder_buffer = decoder_buffer.at[0, 0].set(eos_id)
    decode = needle_run._get_decode_fn(model, max_gen_len)
    logits = decode(
        params,
        decoder_buffer,
        encoder_output,
        encoder_mask,
    )

    constrained_decoder = None
    if constrained:
        from needle.model.constrained import build_constrained_decoder

        constrained_decoder = build_constrained_decoder([tools], tokenizer)

    generated_tokens: list[int] = []
    token_logprobs: list[float] = []
    for index in range(max_gen_len - 1):
        raw_logits = np.asarray(logits[0, index], dtype=np.float64)
        selection_logits = raw_logits
        if constrained_decoder and constrained_decoder.is_active(0):
            selection_logits = constrained_decoder.constrain_logits(
                raw_logits,
                0,
            )
        next_token = int(np.argmax(selection_logits))
        if constrained_decoder:
            constrained_decoder.update(0, next_token)
        if next_token == eos_id:
            break

        generated_tokens.append(next_token)
        token_logprobs.append(_selected_logprob(raw_logits, next_token))
        decoder_buffer = decoder_buffer.at[0, index + 1].set(next_token)
        logits = decode(
            params,
            decoder_buffer,
            encoder_output,
            encoder_mask,
        )

    result = tokenizer.decode(generated_tokens)
    if result.startswith("<tool_call>"):
        result = result[len("<tool_call>") :]
    if normalize and name_map:
        result = needle_run.restore_tool_names(result, name_map)
    return ScoredGeneration(result, tuple(token_logprobs))

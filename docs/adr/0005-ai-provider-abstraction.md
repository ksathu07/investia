# ADR-0005 — Provider-agnostic AI layer with a deterministic provider

**Status:** Accepted · **Date:** 2026-10-02

## Context

The brief requires a provider abstraction (DeepSeek, Nemotron, OpenAI, future providers) and an
application that can switch models through configuration. Two failure modes must be avoided:

1. **Hard-coding one vendor** would make the safety envelope a property of that vendor's model
   behaviour rather than of this codebase.
2. **Depending on a network LLM for core function** would make the product non-functional without an
   API key, non-deterministic in tests, and unable to say anything when the provider is down.

The second point matters most here: the Human Potential Engine's job is to reduce uncertainty from
evidence. That computation is mostly deterministic — weighted sums over measured signals. Only the
*narrative* around it genuinely needs a language model.

## Decision

Define an `AIProvider` interface where `complete()` must return output satisfying a caller-supplied
Zod schema. Implement:

- `heuristic` — **deterministic, offline, no API key.** Computes results from the same inputs an LLM
  would receive. This is the default provider.
- `deepseek`, `nemotron`, `openai` — OpenAI-compatible HTTP implementations.

Selected via `AI_PROVIDER`, with per-task overrides through `AI_TASK_MODEL_JSON` so cheap models
handle summarisation and stronger models handle reasoning.

Every provider gets the same request and must satisfy the same schema, so switching models cannot
change the safety envelope — only the prose quality. When a provider fails or is unconfigured, the
`HeuristicProvider` produces a valid, evidence-grounded result marked `degraded: true`. The product
degrades; it never fabricates.

## Consequences

- The platform works fully offline and with no API key, which is what makes the whole test suite
  deterministic.
- Unit tests for scoring, grounding and guardrails need no network and no mocking of model output.
- Cost control is possible: the expensive path is narrative only, and every run is metered in
  `ai_runs` (tokens, latency, USD) against `AI_HOURLY_COST_LIMIT_USD`.
- The grounding check sits outside every provider, so evidence resolution, confidence downgrade and
  claim rejection are enforced by this codebase, not by the model vendor.
# INVESTIO — AI Architecture

The AI layer reduces uncertainty using evidence. It does **not** predict futures, and the
difference is enforced in code, not just documented.

> **Implementation status (Phases 5 and 6, complete):** the `AIProvider` contract, the prompt
> registry with version pinning, the deterministic `HeuristicProvider`, provider selection with
> degradation, the grounding check, the twin context builder, immutable twin generation with
> content-hash versioning, the AI Twin HTTP routes, and the 13 Human Potential dimensions with
> multi-label pattern recognition are **implemented and tested**. Document extraction and the hosted
> providers remain **unimplemented** — a hosted provider raises a typed internal error rather than
> pretending to work. Nothing unimplemented is claimed as working below.

---

## 1. Non-negotiable rules

| ID | Rule | Enforcement |
| --- | --- | --- |
| INV-1 | No "success probability", no "87% chance of becoming…", no guaranteed ROI | `financialPromiseGuard` regex + Zod schema + tests |
| INV-2 | Every claim carries confidence, evidence, uncertainty, explanation, limitations | `EvidenceGroundedClaim` schema — the LLM output must satisfy it or be discarded |
| INV-3 | Grades are one weak signal, never a proxy for potential | Small, saturating weight in one input; asserted by a test |
| INV-4 | No fabricated skills, employment or evidence | Evidence references must resolve to real rows, or be stripped |
| INV-5 | No unsupported high-stakes automated decisions | `isAdvisory: true` persisted on every assessment; the engine never gates anything |
| INV-6 | No inference of sensitive traits | `protectedAttributeGuard` denies protected-class attributes |
| INV-7 | Financial instruments are not modelled as securities | Schema has no such columns; `db:verify` asserts their absence |
| INV-8 | Demo data never mixes with production | Seed refuses in production; demo rows carry `isDemo` |

---

## 2. Provider abstraction

```ts
interface AIProvider {
  readonly id: 'heuristic' | 'deepseek' | 'nemotron' | 'openai';
  complete<T>(request: AIRequest, schema: ZodType<T>): Promise<AIResult<T>>;
  capabilities(): { jsonMode: boolean; maxOutputTokens: number; supportsSystemRole: boolean };
}
```

| Provider | Transport | Notes |
| --- | --- | --- |
| `heuristic` | none | **Deterministic, offline, no API key.** Computes results from the same inputs the LLM would be given. The platform is fully functional and testable with this provider alone. |
| `deepseek` | OpenAI-compatible | Cost-efficient reasoning tasks. **Phase 5: interface registered, client not implemented** — it throws a typed error rather than returning a fake result. |
| `nemotron` | NVIDIA NIM, OpenAI-compatible | Alternative hosted reasoning model. Same status. |
| `openai` | OpenAI | Reference implementation for the interface. Same status. |

Selected by `AI_PROVIDER`, with per-task overrides via `AI_TASK_MODEL_JSON` so cheap models handle
summarisation while stronger models handle reasoning. **Secrets are read server-side only; no
`NEXT_PUBLIC_` variable ever holds a key.**

Every provider receives the *same* `AIRequest` and must return output satisfying the *same* schema,
so switching models cannot change the safety envelope — only the prose quality.

### Degradation, and what it never becomes

`resolveProvider()` resolves a hosted provider to the heuristic one **when no API key is
configured**, so an unconfigured deployment still works. `runPrompt()` additionally catches any
provider failure — including `AI_OUTPUT_INVALID` — and falls back to the deterministic provider with
`degraded: true`.

This is the rule the whole module exists to protect: **the product degrades, it never fabricates.** A
caller can therefore always distinguish a model-written narrative from a restatement of recorded
facts, and the UI can say so. A provider returning invalid output is retried nowhere and coerced
into nothing — it is discarded.

### The heuristic provider is not a stub

It computes a real, schema-valid, evidence-grounded result from the same inputs a hosted model would
receive, and it is **deterministic** — identical inputs produce a byte-identical result, which is what
makes twin `context_hash` values and assessment reproducibility meaningful. Nothing in it reads the
clock or any random source.

What it cannot do is reason, so it does not pretend to: it emits no score, never claims `HIGH`
confidence, proposes nothing when extracting documents, and says "not enough evidence" when there is
none. Understating is recoverable; overstating is not.

---

## 3. Grounding pipeline

```
User data → Profile knowledge → Evidence store → Twin context (redacted, hashed)
          → LLM → structured output → Zod validation → GROUNDING CHECK → persist + audit
```

The **grounding check** is the safety core:

1. The model returns claims, each citing evidence references.
2. Every reference is resolved against the evidence actually present in the twin's context.
3. Unresolved references are **stripped** from the claim.
4. A claim whose confidence was `HIGH` but which lost references is **downgraded**.
5. A claim with **zero surviving evidence is rejected outright**.
6. What was proposed, resolved, dropped and rejected is recorded in `ai_insights.grounding` and
   `ai_runs`, so the behaviour is auditable rather than silent.

Untrusted input (uploaded CV text, project descriptions) is delimited and allow-listed. Model
output is never trusted: it must pass schema validation and grounding before it reaches the
database.

**Implemented** as `groundClaims()` in `src/server/modules/ai/grounding.ts` — pure, synchronous, and
tested adversarially (the model in those tests is assumed to be lying). Two rules go beyond the
brief:

- **Labels come from our data, not the response.** A reference may resolve while the model has
  renamed it, so the surviving citation takes its `label` from the allowed record. The UI can never
  display a title the model invented for a real reference.
- **Confidence is capped by verification level.** A claim resting entirely on self-reported material
  cannot be `HIGH` confidence, because a confidence figure that ignores the difference between "this
  person says" and "this was checked" would blur the platform's central distinction back into one
  number.

The `groundedClaimSchema` also refuses a `score` that names no `dimension`. A bare number with no axis
attached reads as a verdict on the person rather than a measurement on a named dimension, and there is
deliberately no `overall_potential` dimension for it to attach to.

---

## 4. Output contract

```ts
interface EvidenceGroundedClaim {
  claim: string;
  dimension?: PotentialDimension;
  score?: number;                        // 0–100 on a NAMED dimension only
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  evidence: { ref: string; label: string; detail?: string }[];
  uncertainty: string;
  explanation: string;
  limitations: string[];
  nextActions?: { title: string; rationale: string; effortHours?: number }[];
}
```

`score` is never a probability and is never attached to an outcome. It is a measurement on a
dimension the engine has defined, with its formula persisted.

---

## 5. Human Potential Engine

### Dimensions

`technical_capability` · `problem_solving` · `project_execution` · `consistency` ·
`learning_velocity` · `curiosity` · `leadership` · `communication` · `adaptability` ·
`project_complexity` · `initiative` · `collaboration` · `improvement_over_time`

Each is a documented weighted sum of measurable signals. The response stores every input's raw
value, weight and contribution in `potential_dimension_scores.formula`, so any score can be
recomputed and challenged from persisted data alone.

### Confidence

Derived, never asserted:

```
confidence = f(evidence_count, evidence_recency, verification_level, data_completeness)
```

No evidence → `LOW` confidence and the `INSUFFICIENT_EVIDENCE` pattern. A confident answer built
on nothing is worse than no answer.

### Academic signal (INV-3)

CGPA enters as a single input with a small weight and a **saturation curve** — the difference
between 7.1 and 9.4 cannot outweigh execution or velocity evidence. The brief's scenario is encoded
as a test: Person B (6 projects, high velocity, strong execution, CGPA 7.1) must out-score Person A
(1 project, moderate velocity, CGPA 9.4) on `problem_solving` and `learning_velocity`.

### Pattern recognition, not ranking

Output is a **multi-label** pattern set, never a leaderboard:

`HIGH_EXECUTION_HIGH_VELOCITY` · `DEEP_SPECIALIST` · `DOMINANT_TECHNICAL` · `LEADERSHIP_BUILDER` ·
`RESILIENT_REBUILDER` · `EMERGING_CROSS_DISCIPLINARY` · `EARLY_STAGE_PROMISING` · `STEADY_CONSISTENT` ·
`INSUFFICIENT_EVIDENCE`

Each pattern carries `matchedEvidence`, `counterEvidence` and `confidence`. Reporting
counter-evidence is what keeps recognition honest: a system that only ever finds strengths is not
analysing, it is flattering.

### What the engine deliberately does not produce

- A composite "potential score" presented as a verdict
- A probability of any career outcome
- An automated decision about funding, admission or hiring
- Any inference about protected characteristics

---

## 6. Reliability, cost and safety

| Concern | Mechanism |
| --- | --- |
| Reproducibility | Every run records `prompt_key` + `prompt_version` + model in `ai_runs` |
| Idempotence | `context_hash` / `evidence_snapshot_hash` — same inputs produce the same twin/assessment |
| Timeouts | `AI_TIMEOUT_MS`, enforced with `AbortSignal` |
| Retries | Exponential backoff with jitter, `AI_MAX_RETRIES` |
| Failure isolation | Per-provider circuit breaker; a failed provider degrades rather than cascades |
| Cost control | Tokens, latency and estimated USD recorded per run; `AI_HOURLY_COST_LIMIT_USD` ceiling; per-route rate limits on the `ai` bucket |
| Output validity | Zod validation; invalid output is a typed `AI_OUTPUT_INVALID` failure, never persisted |
| Degradation | If a provider fails or is unconfigured, `HeuristicProvider` produces a valid, evidence-grounded result marked `degraded: true` |
| Durability | Regeneration and extraction run as jobs in the `jobs` table, so they survive restarts |
| Observability | `requestId` flows from the HTTP request into the AI run row |

### Guardrails

Applied to both prompt and output:

- `financialPromiseGuard` — rejects ROI/guarantee/return language
- `protectedAttributeGuard` — rejects protected-class inference
- `advisoryOnlyGuard` — enforces `isAdvisory` on assessments
- `groundingCheck` — resolves, strips, downgrades, rejects
- Schema validation — an unparseable response is discarded, not coerced

---

## 7. Document intelligence

```
UPLOAD → PARSER → TEXT EXTRACTION → ENTITY EXTRACTION → EVIDENCE CLASSIFICATION
       → USER CONFIRMATION → PROFILE UPDATE
```

Extraction produces a **proposal** in `document_extractions`. Nothing is written to the profile
until the user accepts individual fields. This is the mechanism that prevents a mis-parsed CV from
silently inventing a claim — the risk the brief calls out explicitly.
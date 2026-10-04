import { z } from 'zod';
import { AppError } from '../../lib/errors';

/**
 * The AI provider contract.
 *
 * One interface, several implementations, and a guarantee that switching between them
 * cannot change the *safety* envelope — only the quality of the prose. That is why
 * `complete()` takes the output schema as an argument rather than returning a string:
 * no provider is permitted to hand back something the caller then has to trust.
 *
 * The `heuristic` provider is not a stub or a placeholder. It computes its output
 * deterministically from the same inputs an LLM would receive, which is what makes the
 * platform testable offline and reproducible in production. The product degrades to it;
 * it never degrades to fabrication.
 */

export const providerIdSchema = z.enum(['heuristic', 'deepseek', 'nemotron', 'openai']);
export type ProviderId = z.infer<typeof providerIdSchema>;

/** Why a run was attempted, used to select a per-task model override. */
export type AiTask = 'summarize' | 'reasoning' | 'extract' | 'insight';

export interface ProviderCapabilities {
  /** Whether the provider can be asked for JSON directly rather than parsed out of prose. */
  jsonMode: boolean;
  maxOutputTokens: number;
  supportsSystemRole: boolean;
  /** False for the offline provider, so callers can avoid pretending a network call happened. */
  network: boolean;
}

export interface AiRequest {
  /** Registered prompt key, recorded on the run for reproducibility. */
  promptKey: string;
  promptVersion: number;
  task: AiTask;
  /** Rendered system instruction. Untrusted input never appears here. */
  system: string;
  /** Rendered user content. Anything untrusted must already be delimited by the caller. */
  user: string;
  maxOutputTokens?: number;
}

export type AiRunStatus = 'OK' | 'DEGRADED' | 'INVALID_OUTPUT' | 'TIMEOUT' | 'ERROR';

export interface AiResult<T> {
  data: T;
  provider: ProviderId;
  model: string;
  /** True when a real model was unavailable and a deterministic result was substituted. */
  degraded: boolean;
  /** Null for the offline provider; present for metered network calls. */
  usage: { inputTokens: number; outputTokens: number; estimatedUsd: number } | null;
  latencyMs: number;
}

/**
 * Raised when a provider returns output that does not satisfy the requested schema.
 *
 * A distinct type so the caller can record `INVALID_OUTPUT` and fall back, rather than
 * persisting a coerced approximation of what the model said.
 */
export class AiOutputInvalidError extends AppError {
  constructor(
    readonly providerId: ProviderId,
    readonly issues: unknown,
  ) {
    super('AI_OUTPUT_INVALID', `Provider ${providerId} returned output that failed validation`, {
      status: 502,
      details: issues,
    });
  }
}

export interface AIProvider {
  readonly id: ProviderId;
  readonly model: string;
  capabilities(): ProviderCapabilities;
  /**
   * Produce a value satisfying `schema`, or throw.
   *
   * Implementations must not silently coerce: an unparseable response is discarded by
   * the caller, not repaired here.
   */
  complete<T>(request: AiRequest, schema: z.ZodType<T>): Promise<AiResult<T>>;
}

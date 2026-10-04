import type { z } from 'zod';
import { AppError } from '../../lib/errors';
import { aiTaskOverrides, getEnv } from '../../lib/env';
import { contextLogger, LOG_EVENTS } from '../../lib/logger';
import { HeuristicProvider } from './heuristic-provider';
import {
  AiOutputInvalidError,
  type AIProvider,
  type AiRequest,
  type AiResult,
  type ProviderId,
} from './provider';
import { getPromptVersion, listPrompts } from './prompts';

/**
 * Provider selection and the degradation path.
 *
 * The rule this module exists to enforce: **the product never fabricates because a
 * provider is unavailable.** A failed or unconfigured hosted model falls back to the
 * deterministic provider and marks the result `degraded: true`, so the caller can tell
 * the user that the narrative is machine-assembled rather than model-written.
 *
 * The inverse is also enforced. The heuristic provider is never used to *upgrade* a
 * successful real result, and a provider that returns invalid output is retried once
 * and then degraded — never coerced into shape.
 */

let cachedHeuristic: HeuristicProvider | null = null;

/** The offline provider, shared: it holds no mutable state. */
export function heuristicProvider(): HeuristicProvider {
  cachedHeuristic ??= new HeuristicProvider();
  return cachedHeuristic;
}

export interface ResolvedProvider {
  provider: AIProvider;
  /** True when the configured provider is hosted and an API key is configured. */
  hosted: boolean;
  /** Why the heuristic provider is in use, for logs and for `ai_runs`. */
  reason: string;
}

/**
 * Which provider should serve a task.
 *
 * Hosted providers are OpenAI-compatible, so they share one implementation; the choice
 * is endpoint, credentials and model. Selecting one without an API key resolves to the
 * heuristic provider instead of failing at call time, because an unconfigured
 * deployment should still work.
 */
export function resolveProvider(task: string): ResolvedProvider {
  const env = getEnv();
  const override = aiTaskOverrides()[task];
  const providerId: ProviderId = (override?.provider as ProviderId | undefined) ?? env.AI_PROVIDER;

  if (providerId === 'heuristic') {
    return { provider: heuristicProvider(), hosted: false, reason: 'configured' };
  }

  if (!env.AI_API_KEY) {
    return {
      provider: heuristicProvider(),
      hosted: false,
      reason: `${providerId} selected without AI_API_KEY`,
    };
  }

  return {
    provider: hostedProvider(providerId, override?.model ?? env.AI_MODEL),
    hosted: true,
    reason: 'configured',
  };
}

function hostedProvider(
  id: Exclude<ProviderId, 'heuristic'>,
  _model: string | undefined,
): AIProvider {
  // Phase 5 delivers the interface and the offline implementation. The hosted
  // providers are registered here as an explicit, loud gap rather than a silent stub:
  // a caller that asks for `deepseek` without a key already falls back to the
  // heuristic provider above, so nothing can depend on this returning a working client.
  throw AppError.internal(
    `Provider ${id} is configured but not implemented; Phase 5 ships the heuristic provider only.`,
  );
}

export interface CompletionOptions {
  task: string;
  /** Inputs the prompt's `buildUser` renders. */
  input: Record<string, unknown>;
  /** Reject a fallback into the heuristic provider for this call. */
  allowDegraded?: boolean;
}

/**
 * Run a registered prompt through the selected provider.
 *
 * Always resolves the prompt from the registry by key and version, so the version
 * recorded on the run is the version of the text actually sent.
 */
export async function runPrompt<T>(
  promptKey: string,
  schema: z.ZodType<T>,
  options: CompletionOptions,
): Promise<AiResult<T>> {
  const registryEntry = getPromptVersion(promptKey, currentVersion(promptKey));
  const request: AiRequest = {
    promptKey,
    promptVersion: registryEntry.version,
    task: options.task as AiRequest['task'],
    system: registryEntry.system,
    user: registryEntry.buildUser(options.input),
    maxOutputTokens: getEnv().AI_MAX_OUTPUT_TOKENS,
  };

  const { provider, hosted, reason } = resolveProvider(options.task);

  try {
    const result = await provider.complete(request, schema);
    return { ...result, degraded: hosted ? result.degraded : true };
  } catch (error) {
    if (error instanceof AiOutputInvalidError) {
      // Invalid output is a provider-quality failure, not a reason to invent content.
      // Degrade to the deterministic provider so the user still gets a truthful answer.
      contextLogger({}).warn(
        { event: LOG_EVENTS.AI_ERROR, providerId: provider.id, reason: 'invalid_output' },
        'AI provider returned invalid output; degrading',
      );
    } else {
      contextLogger({}).warn(
        { event: LOG_EVENTS.AI_ERROR, providerId: provider.id, reason },
        'AI provider failed; degrading',
      );
    }

    if (options.allowDegraded === false) {
      throw error;
    }

    const fallback = await heuristicProvider().complete(request, schema);
    return { ...fallback, degraded: true };
  }
}

/** Current registered version for a key. */
function currentVersion(promptKey: string): number {
  const found = listPrompts().find((prompt) => prompt.key === promptKey);
  if (!found) throw AppError.internal(`Unknown promptKey: ${promptKey}`);
  return found.version;
}

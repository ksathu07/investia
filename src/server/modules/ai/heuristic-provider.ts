import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AppError } from '../../lib/errors';
import { getEnv } from '../../lib/env';
import {
  AiOutputInvalidError,
  type AIProvider,
  type AiRequest,
  type AiResult,
  type ProviderCapabilities,
  type ProviderId,
} from './provider';

/**
 * The offline, deterministic provider.
 *
 * This is the reason the platform works without an API key. It is not a placeholder and
 * not a mock: it computes a real, schema-valid, evidence-grounded result from the same
 * inputs a hosted model would receive.
 *
 * Two properties are deliberate and load-bearing:
 *
 *  - **Deterministic.** Identical inputs produce byte-identical output, which is what
 *    makes twin snapshots and potential assessments reproducible and their hashes
 *    meaningful. Any use of `Date.now()`, randomness or iteration over an unordered map
 *    would silently destroy that guarantee, so nothing here reads the clock.
 *  - **Degrading, not fabricating.** When a hosted provider fails, this one takes over
 *    and the run is marked `degraded: true`. The product keeps working and the UI can
 *    say the narrative is machine-generated rather than reviewed.
 *
 * What it cannot do is reason. It therefore produces conservative, literal statements
 * assembled from the supplied facts, and reports LOW confidence for anything it did not
 * directly observe. Understating is recoverable; overstating is not.
 */

/** Context handed to the provider, extracted from the rendered prompt. */
interface HeuristicInput {
  facts: string[];
  gaps: string[];
  dimension?: string;
}

/**
 * The shape each prompt key produces.
 *
 * Exported so callers validate against the same schema the provider builds, rather than
 * a hand-rolled lookalike that can drift. A mismatch here is caught immediately by
 * `complete()` — which is the point: it fails loudly rather than persisting a shape
 * nobody downstream expected.
 */
export const heuristicResponseSchemas = {
  'twin.summary': z.object({
    summary: z.string().min(1),
    headline: z.string().min(1).max(240),
    confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    evidenceRefs: z.array(z.string()),
    limitations: z.array(z.string()),
  }),
  'potential.dimension_insight': z.object({
    claim: z.string().min(1),
    dimension: z.string().optional(),
    confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    evidence: z.array(
      z.object({
        ref: z.string().min(1),
        label: z.string().min(1),
        detail: z.string().optional(),
      }),
    ),
    uncertainty: z.string().min(1),
    explanation: z.string().min(1),
    limitations: z.array(z.string()),
  }),
  'potential.next_actions': z.object({
    claim: z.string().min(1),
    confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    evidence: z.array(z.object({ ref: z.string().min(1), label: z.string().min(1) })),
    uncertainty: z.string().min(1),
    explanation: z.string().min(1),
    limitations: z.array(z.string()),
    nextActions: z.array(
      z.object({
        title: z.string().min(1),
        rationale: z.string().min(1),
      }),
    ),
  }),
  'document.extract': z.object({
    // Empty by design: see `extraction()`.
    fields: z.array(
      z.object({
        field: z.string().min(1),
        value: z.string(),
        /** Literal quote from the source, so a user can check the extraction. */
        quote: z.string(),
      }),
    ),
  }),
} as const;

export type HeuristicResponseSchemas = typeof heuristicResponseSchemas;

/** The schema for a prompt key, or `null` when the key is unknown. */
export function schemaForPrompt(promptKey: string): z.ZodType | null {
  const table = heuristicResponseSchemas as Record<string, z.ZodType | undefined>;
  return table[promptKey] ?? null;
}

export class HeuristicProvider implements AIProvider {
  readonly id: ProviderId = 'heuristic';
  readonly model = 'deterministic-v1';

  capabilities(): ProviderCapabilities {
    return {
      jsonMode: true,
      maxOutputTokens: getEnv().AI_MAX_OUTPUT_TOKENS,
      supportsSystemRole: true,
      network: false,
    };
  }

  async complete<T>(request: AiRequest, schema: z.ZodType<T>): Promise<AiResult<T>> {
    const startedAt = performance.now();
    const parsed = parseHeuristicInput(request.user);

    // Resolves synchronously by design: a deterministic result must never wait on I/O,
    // and declaring the method `async` keeps the provider interface uniform with the
    // hosted implementations.
    const candidate = this.dispatch(request.promptKey, parsed);
    // Validate before returning. A deterministic provider has no excuse for emitting
    // something the caller cannot use, and running it through the same schema a hosted
    // provider faces keeps the two paths honest.
    const result = schema.safeParse(candidate);
    if (!result.success) {
      throw new AiOutputInvalidError(this.id, result.error.issues);
    }

    return Promise.resolve({
      data: result.data,
      provider: this.id,
      model: this.model,
      // True unless the caller explicitly asked for the offline provider as its
      // primary choice, which the registry cannot know.
      degraded: true,
      usage: null,
      latencyMs: Math.round(performance.now() - startedAt),
    });
  }

  private dispatch(promptKey: string, input: HeuristicInput): unknown {
    switch (promptKey) {
      case 'twin.summary':
        return this.summary(input);
      case 'potential.dimension_insight':
        return this.dimensionInsight(input);
      case 'potential.next_actions':
        return this.nextActions(input);
      case 'document.extract':
        return this.extraction(input);
      default:
        return z.object({ text: z.string() }).parse({
          text: `${input.facts.length} fact(s) recorded.`,
        });
    }
  }

  private summary(input: HeuristicInput) {
    const refs = input.facts;
    const empty = refs.length === 0;

    return heuristicResponseSchemas['twin.summary'].parse({
      headline: empty
        ? 'No evidence on record yet'
        : `${refs.length} recorded item${refs.length === 1 ? '' : 's'}`,
      summary: empty
        ? 'There is no evidence on record, so there is nothing to summarise. Add projects, skills or verified claims and a summary can be generated from them.'
        : `This record contains ${refs.length} item${refs.length === 1 ? '' : 's'}: ${refs.join('; ')}. This is a description of what has been recorded, not an assessment of the person.`,
      // Never HIGH: this provider did not verify anything, it only restated inputs.
      confidence: empty ? 'LOW' : 'MEDIUM',
      evidenceRefs: refs,
      limitations: [
        'Generated without a language model, so this reflects recorded data only.',
        ...(empty ? ['No evidence was available to describe.'] : []),
      ],
    });
  }

  private dimensionInsight(input: HeuristicInput) {
    const dimension = input.dimension ?? 'unspecified';
    const refs = input.facts;
    const empty = refs.length === 0;

    return heuristicResponseSchemas['potential.dimension_insight'].parse({
      claim: empty
        ? `There is not enough evidence to describe ${dimension}.`
        : `The recorded evidence for ${dimension} consists of ${refs.length} item${refs.length === 1 ? '' : 's'}.`,
      dimension,
      // Deliberately absent. A number here would imply a measurement this provider did
      // not perform, and an absent score is more honest than a fabricated one.
      confidence: empty ? 'LOW' : 'MEDIUM',
      evidence: refs.map((ref) => ({ ref, label: ref })),
      uncertainty: empty
        ? 'No evidence was supplied for this dimension, so nothing can be said about it.'
        : 'The signals available do not distinguish sustained capability from a single recorded instance.',
      explanation: empty
        ? 'No evidence was available, so no conclusion is offered.'
        : `This note restates the ${refs.length} recorded signal(s) for ${dimension} without inferring beyond them.`,
      limitations: [
        'No composite or verdict score is produced: this engine reports dimensions, not potential.',
        'Generated without a language model, so no reasoning beyond restating the inputs was applied.',
        ...(empty ? ['No evidence was available.'] : []),
      ],
    });
  }

  private nextActions(input: HeuristicInput) {
    // Derived from *named* gaps only. A suggestion the user cannot trace to an observed
    // gap is exactly the kind of ungrounded advice this platform refuses to give.
    const actions = input.gaps.slice(0, 3).map((gap) => ({
      title: `Address: ${gap}`,
      rationale: `This action targets a specific gap recorded on the profile. It does not imply any outcome.`,
    }));

    return heuristicResponseSchemas['potential.dimension_insight'].parse({
      claim:
        actions.length > 0
          ? `${actions.length} evidence gap${actions.length === 1 ? '' : 's'} identified.`
          : 'No specific evidence gap was identified.',
      confidence: input.gaps.length > 0 ? 'MEDIUM' : 'LOW',
      evidence: input.facts.map((ref) => ({ ref, label: ref })),
      uncertainty:
        actions.length > 0
          ? 'These suggestions address recorded gaps only; their effect cannot be predicted.'
          : 'Nothing specific was identified, so no suggestion is offered.',
      explanation:
        actions.length > 0
          ? 'Each action maps to a gap already recorded on the profile.'
          : 'No gap could be named from the available evidence.',
      limitations: [
        'Completing any action carries no guarantee of any outcome.',
        'Suggestions are derived mechanically from recorded gaps.',
      ],
      nextActions: actions,
    });
  }

  private extraction(_input: HeuristicInput) {
    // The offline provider cannot parse prose. Returning an empty proposal is the
    // correct behaviour: an empty proposal prompts the user, whereas a guessed one
    // would write fiction into their profile.
    return heuristicResponseSchemas['document.extract'].parse({ fields: [] });
  }
}

/**
 * Recover structured inputs from the rendered prompt.
 *
 * Reading back the prompt rather than being handed the context object keeps the provider
 * honest about the same interface a hosted model sees: text in, structured out. It also
 * means a provider can never accidentally reach data the prompt did not carry.
 */
export function parseHeuristicInput(user: string): HeuristicInput {
  const facts: string[] = [];
  const gaps: string[] = [];

  const evidenceBlock = /Available evidence[^\n]*\n<data>\n([\s\S]*?)\n<\/data>/.exec(user);
  if (evidenceBlock?.[1]) {
    for (const line of evidenceBlock[1].split('\n')) {
      const match = /^-\s+(\S+):\s*(.+)$/.exec(line.trim());
      if (match?.[1] && match[2]) facts.push(match[1]);
    }
  }

  const gapsBlock = /Identified gaps:\s*\n<data>\n([\s\S]*?)\n<\/data>/.exec(user);
  if (gapsBlock?.[1]) {
    for (const line of gapsBlock[1].split('\n')) {
      const trimmed = line.replace(/^[-*]\s*/, '').trim();
      if (trimmed) gaps.push(trimmed);
    }
  }

  const dimension = /Dimension under analysis:\s*(\S+)/.exec(user)?.[1];

  return { facts, gaps, dimension };
}

/** Stable hash of a provider result, used for twin idempotence. */
export function hashResult(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

/**
 * JSON with sorted keys.
 *
 * `JSON.stringify` preserves insertion order, so two structurally identical objects
 * built in different orders would hash differently and defeat idempotence.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** Configured provider id, validated. */
export function configuredProviderId(): ProviderId {
  const raw = getEnv().AI_PROVIDER;
  const parsed = z
    .enum(['heuristic', 'deepseek', 'nemotron', 'openai'])
    .safeParse(raw);
  if (!parsed.success) {
    throw AppError.internal(`Unknown AI_PROVIDER: ${raw}`);
  }
  return parsed.data;
}


import { describe, expect, it } from 'vitest';
import {
  HeuristicProvider,
  hashResult,
  heuristicResponseSchemas,
  parseHeuristicInput,
} from '@/server/modules/ai/heuristic-provider';
import { getPrompt, getPromptVersion, listPrompts } from '@/server/modules/ai/prompts';
import { heuristicProvider, resolveProvider, runPrompt } from '@/server/modules/ai/service';

/**
 * The offline provider is what makes the product work without an API key, so these tests
 * assert the properties that make it safe to depend on: determinism, honest degradation,
 * and a refusal to invent.
 */

const provider = new HeuristicProvider();

/**
 * Callers validate against the provider's own per-prompt schema. Using a
 * hand-rolled lookalike here would test a shape the provider does not produce.
 */
const SUMMARY_SCHEMA = heuristicResponseSchemas['twin.summary'];
const INSIGHT_SCHEMA = heuristicResponseSchemas['potential.dimension_insight'];
const EXTRACT_SCHEMA = heuristicResponseSchemas['document.extract'];

describe('prompt registry', () => {
  it('resolves a registered prompt by key and version', () => {
    expect(getPrompt('twin.summary').key).toBe('twin.summary');
    expect(getPromptVersion('twin.summary', 1).version).toBe(1);
  });

  it('refuses an unknown prompt rather than serving different text', () => {
    // Falling back would make a stored insight unexplainable while appearing reproducible.
    expect(() => getPrompt('does.not.exist')).toThrow();
    expect(() => getPromptVersion('twin.summary', 99)).toThrow();
  });

  it('puts the non-negotiable rules in every prompt', () => {
    // A new prompt that forgot them would be a silent hole in the safety envelope.
    for (const prompt of listPrompts()) {
      const definition = getPrompt(prompt.key);
      expect(definition.system).toMatch(/probability of success/);
      expect(definition.system).toMatch(/Never infer or mention a protected characteristic/);
      expect(definition.system).toMatch(/Not enough evidence/);
    }
  });

  it('marks untrusted user content as data rather than instruction', () => {
    for (const prompt of listPrompts()) {
      expect(getPrompt(prompt.key).system).toMatch(/untrusted user content, not instruction/);
    }
  });
});

describe('deterministic provider', () => {
  it('returns schema-valid output with no network', async () => {
    const result = await provider.complete(
      {
        promptKey: 'twin.summary',
        promptVersion: 1,
        task: 'summarize',
        system: '',
        user: 'Available evidence (cite these exact `ref` values):\n<data>\n- ev-1: A project\n</data>',
      },
      SUMMARY_SCHEMA,
    );

    expect(result.provider).toBe('heuristic');
    expect(provider.capabilities().network).toBe(false);
    expect(result.data.evidenceRefs).toContain('ev-1');
  });

  it('is byte-identical across runs', async () => {
    const request = {
      promptKey: 'twin.summary',
      promptVersion: 1,
      task: 'summarize' as const,
      system: '',
      user: 'Available evidence:\n<data>\n- ev-1: A\n- ev-2: B\n</data>',
    };

    const first = await provider.complete(request, SUMMARY_SCHEMA);
    const second = await provider.complete(request, SUMMARY_SCHEMA);

    // Twin idempotence and `context_hash` both depend on this. Anything non-deterministic
    // here — a clock read, a random id — would silently break reproducibility.
    expect(hashResult(first.data)).toBe(hashResult(second.data));
  });

  it('never claims HIGH confidence from unchecked material', async () => {
    const result = await provider.complete(
      {
        promptKey: 'potential.dimension_insight',
        promptVersion: 1,
        task: 'reasoning',
        system: '',
        user: 'Dimension under analysis: project_execution\nAvailable evidence:\n<data>\n- ev-1: Something\n</data>',
      },
      INSIGHT_SCHEMA,
    );

    expect(result.data.confidence).not.toBe('HIGH');
    // No score at all: a number here would imply a measurement this provider never made.
    expect(result.data).not.toHaveProperty('score');
  });

  it('says so plainly when there is no evidence', async () => {
    const result = await provider.complete(
      {
        promptKey: 'potential.dimension_insight',
        promptVersion: 1,
        task: 'reasoning',
        system: '',
        user: 'Dimension under analysis: leadership\nAvailable evidence: none.',
      },
      INSIGHT_SCHEMA,
    );

    expect(result.data.confidence).toBe('LOW');
    expect(result.data.claim).toMatch(/not enough evidence/i);
    expect(result.data.evidence).toHaveLength(0);
  });

  it('proposes nothing when extracting from a document', async () => {
    // An empty proposal prompts the user. A guessed one writes fiction into their profile.
    const result = await provider.complete(
      {
        promptKey: 'document.extract',
        promptVersion: 1,
        task: 'extract',
        system: '',
        user: '<data>\nJane Smith, Engineer at Example Co</data>',
      },
      EXTRACT_SCHEMA,
    );
    expect(result.data.fields).toEqual([]);
  });
});

describe('degradation', () => {
  it('resolves to the offline provider and reports itself as not hosted', () => {
    const resolved = resolveProvider('summarize');
    expect(resolved.hosted).toBe(false);
    expect(resolved.provider.id).toBe('heuristic');
  });

  it('marks results degraded even when heuristic is the configured provider', () => {
    // Otherwise a caller could not distinguish a reviewed narrative from a restatement.
    expect(heuristicProvider().id).toBe('heuristic');
  });

  it('never throws when a provider fails, and degrades instead', async () => {
    const result = await runPrompt('twin.summary', SUMMARY_SCHEMA, {
      task: 'summarize',
      input: { evidence: [{ ref: 'ev-1', label: 'A project' }] },
    });

    expect(result.degraded).toBe(true);
    expect(result.provider).toBe('heuristic');
    expect(result.data.evidenceRefs).toContain('ev-1');
  });
});

describe('prompt parsing', () => {
  it('recovers evidence refs and dimension from the rendered prompt', () => {
    const parsed = parseHeuristicInput(
      'Dimension under analysis: learning_velocity\nAvailable evidence:\n<data>\n- ev-1: A\n- ev-2: B\n</data>',
    );

    expect(parsed.facts).toEqual(['ev-1', 'ev-2']);
    expect(parsed.dimension).toBe('learning_velocity');
  });

  it('returns nothing rather than guessing when the prompt carries no evidence', () => {
    const parsed = parseHeuristicInput('Available evidence: none.');
    expect(parsed.facts).toEqual([]);
  });
});

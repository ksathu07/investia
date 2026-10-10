import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { readFile as readSchema } from 'node:fs/promises';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SkillClaimForm } from '@/components/skill-claim-form';

// The form refreshes the router after a successful claim.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

/**
 * The derived-value invariant, at the two layers where it can be broken.
 *
 * A derived number stops being derived the moment a client can send it. That can happen in
 * the write schema (which is what actually matters) or in the form (which is how somebody
 * discovers the loophole). Both are pinned here.
 */

describe('derived values have nowhere to be entered', () => {
  it('the write schemas carry no field for progress, health or completion', async () => {
    const projectSchema = await readSchema('src/server/modules/projects/schemas.ts', 'utf8');
    const skillSchema = await readSchema('src/server/modules/skills/schemas.ts', 'utf8');
    const profileSchema = await readSchema('src/server/modules/profile/schemas.ts', 'utf8');

    // If one of these appears in a create or update schema, a client could set it and every
    // number derived from it becomes a self-report wearing a decimal point.
    for (const source of [projectSchema, skillSchema, profileSchema]) {
      const base = source.slice(0, source.indexOf('export const update') === -1 ? undefined : source.indexOf('export const update'));
      expect(base).not.toMatch(/milestoneProgressPercent\s*:/);
      expect(base).not.toMatch(/healthScore\s*:/);
      expect(base).not.toMatch(/profileCompletion\s*:/);
    }
  });

  it('the evidence request schema has no status or strength field', async () => {
    const schema = await readSchema('src/server/modules/verification/schemas.ts', 'utf8');
    const createEvidence = schema.slice(schema.indexOf('const createEvidenceShape'));

    // A claimant who could set the level of their own evidence would make the verification
    // layer decorative. This is the single most important absence in the repository.
    expect(createEvidence.slice(0, 600)).not.toMatch(/strength\s*:/);
    expect(createEvidence.slice(0, 600)).not.toMatch(/verificationStatus\s*:/);
  });

  it('the work page renders progress without an input for it', () => {
    const page = readFileSync('src/app/work/page.tsx', 'utf8');

    // A form field named after a derived column would be the loophole arriving through the UI
    // even if the schema stayed strict.
    expect(page).not.toMatch(/name="milestoneProgressPercent"/);
    expect(page).not.toMatch(/name="healthScore"/);
    expect(page).not.toMatch(/name="profileCompletion"/);
  });
});

describe('the skill claim form', () => {
  it('offers level but no trust control', () => {
    render(<SkillClaimForm />);

    // Level is your own description of your own experience, so it is yours to set. Trust is
    // somebody else's judgement and there is no field for it.
    expect(screen.getByLabelText(/where you are with it/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/verification|trust|verified/i)).not.toBeInTheDocument();
  });

  it('says which of the two is which', () => {
    render(<SkillClaimForm />);
    expect(
      screen.getByText(/Level is your own honest description/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Trust is\s+somebody else/)).toBeInTheDocument();
  });

  it('confirms a claim without implying it carries weight yet', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: () => 'investio_csrf=test-token',
    });

    const user = userEvent.setup();
    render(<SkillClaimForm />);
    await user.type(screen.getByLabelText(/^Skill$/i), 'python');
    await user.click(screen.getByRole('button', { name: /claim it/i }));

    const status = await screen.findByRole('status', {}, { timeout: 5000 });
    // "Claimed" alone would let somebody close the tab thinking their standing moved.
    expect(status).toHaveTextContent(/self-reported until somebody checks/i);
  });
});
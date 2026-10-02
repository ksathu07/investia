import { Grid, Item, Section } from './sections';

/**
 * Module explainers: Human Potential Engine, AI Twin, trust ladder, module map
 * and support infrastructure.
 *
 * The dimension list and the verification ladder are the system's real
 * configuration (mirrored from the code) rather than marketing copy, so the
 * landing page cannot drift from what the platform actually does.
 */

/** Mirrors `potentialDimensionEnum` in src/server/db/schema/enums.ts */
const DIMENSIONS = [
  { name: 'Technical capability', signal: 'Skill levels weighted by the verification level behind them, and by the complexity of the projects using them.' },
  { name: 'Problem solving', signal: 'Completed projects, assessment results, and evidence of iteration after failure.' },
  { name: 'Project execution', signal: 'Milestone completion ratio and median milestone progress across owned projects.' },
  { name: 'Consistency', signal: 'Regularity of activity over time rather than total volume.' },
  { name: 'Learning velocity', signal: 'Rate of new skills acquired, weighted by logged hours and completion.' },
  { name: 'Curiosity', signal: 'Breadth of self-initiated exploration across domains, and work started without a stated requirement.' },
  { name: 'Leadership', signal: 'Team size on projects, ownership of shared outcomes, mentoring activity.' },
  { name: 'Communication', signal: 'Documented work — architecture notes, documentation, mentoring feedback — not self-assessment.' },
  { name: 'Adaptability', signal: 'Pivots after blocked milestones, plus breadth across technologies.' },
  { name: 'Project complexity', signal: 'Declared complexity cross-checked against architecture and technology count.' },
  { name: 'Initiative', signal: 'Projects started and led without an external requirement.' },
  { name: 'Collaboration', signal: 'Multi-member projects, peer review, and contributions attributed to shared work.' },
  { name: 'Improvement over time', signal: 'Change in the other twelve dimensions across assessment snapshots.' },
];

/** Mirrors `verificationStatusEnum`. */
const LADDER = [
  { level: 'UNVERIFIED', tone: 'var(--color-trust-unverified)', body: 'No evidence attached. The default for a newly created claim.' },
  { level: 'SELF_REPORTED', tone: 'var(--color-trust-self)', body: 'Stated by the owner. Counted, but weighted as an assertion rather than a fact.' },
  { level: 'DOCUMENT_VERIFIED', tone: 'var(--color-trust-document)', body: 'An uploaded artefact was checked against the claim.' },
  { level: 'SOURCE_VERIFIED', tone: 'var(--color-trust-source)', body: 'Confirmed against an independent external source.' },
  { level: 'MENTOR_VERIFIED', tone: 'var(--color-trust-mentor)', body: 'A mentor with relevant expertise reviewed the work directly.' },
  { level: 'ORGANIZATION_VERIFIED', tone: 'var(--color-trust-organization)', body: 'Confirmed by an employer, university or institution.' },
];

const MODULES = [
  { name: 'Profile', body: 'Identity, skills, projects, learning, achievements and goals, with per-section privacy control.' },
  { name: 'AI Twin', body: 'A versioned, evidence-grounded knowledge model that answers questions about a profile.' },
  { name: 'Human Potential Engine', body: 'Thirteen transparent dimensions, multi-label pattern recognition, and stated limitations.' },
  { name: 'Project intelligence', body: 'Problem, solution, architecture, milestones, metrics, and derived project health.' },
  { name: 'Learning intelligence', body: 'Logged learning only — velocity, progression and gaps computed from real hours and completions.' },
  { name: 'Mentor network', body: 'Expertise, availability, requests, sessions, structured feedback and reputation.' },
  { name: 'Opportunity network', body: 'Internships, grants, competitions and research, matched with a stated reason for every match.' },
  { name: 'Document intelligence', body: 'CV and certificate parsing into reviewable proposals — never a silent profile write.' },
  { name: 'Trust layer', body: 'Evidence, verification records, reports and moderation with a full audit trail.' },
  { name: 'Support infrastructure', body: 'Sponsorship, grants and milestone support with an explicit state machine and disputes.' },
  { name: 'Analytics', body: 'Platform-wide metrics computed from the same tables the dashboards read.' },
  { name: 'Security and audit', body: 'Capability-based authorization, rate limiting, upload validation and append-only logs.' },
];

export function EngineShowcase() {
  return (
    <Section
      id="engine"
      eyebrow="Human Potential Engine"
      title="Thirteen dimensions. Every one inspectable."
      lede="Each dimension is a documented weighted sum of measurable signals. The response stores the exact contribution of every input, so any score can be recomputed and challenged. There is no composite “potential score” and no probability of any future outcome."
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {DIMENSIONS.map((dimension) => (
          <article key={dimension.name} className="card p-5">
            <h3 className="text-sm font-semibold">{dimension.name}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-secondary)]">
              {dimension.signal}
            </p>
          </article>
        ))}
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <div className="card p-6">
          <h3 className="text-sm font-semibold">Grades are one weak signal</h3>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-secondary)]">
            Academic performance feeds a single input with a small weight and a saturation curve.
            A strong builder with ordinary grades can and does outrank a high grader with one
            project — this behaviour is enforced by a test case, not by intention.
          </p>
        </div>
        <div className="card p-6">
          <h3 className="text-sm font-semibold">Confidence is measured, not asserted</h3>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-secondary)]">
            Confidence derives from evidence volume, recency and verification level. With no
            evidence the system reports insufficient evidence instead of a confident-looking score,
            because a confident answer built on nothing is worse than no answer.
          </p>
        </div>
      </div>
    </Section>
  );
}

export function TrustLadder() {
  return (
    <Section
      id="trust"
      eyebrow="Trust layer"
      title="Six states, one honest order."
      lede="Every claim carries an evidence status. Verification decisions are appended to an immutable ledger, so trust can always be reconstructed — including when it is revoked."
    >
      <ol className="space-y-2">
        {LADDER.map((step, index) => (
          <li key={step.level} className="card grid gap-3 p-4 sm:grid-cols-[28px_200px_1fr]">
            <span
              aria-hidden="true"
              className="tabular mt-0.5 text-xs text-[var(--color-ink-faint)]"
            >
              {index + 1}
            </span>
            <span className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ backgroundColor: step.tone }}
              />
              <span className="tabular text-xs">{step.level}</span>
            </span>
            <span className="text-sm text-[var(--color-ink-secondary)]">{step.body}</span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export function CapabilityMatrix() {
  return (
    <Section
      id="modules"
      eyebrow="Modules"
      title="What the platform is made of."
      lede="Five roles — talent, investor, mentor, organization and administrator — sharing one evidence model, one authorization system and one audit trail."
    >
      <Grid cols={3}>
        {MODULES.map((module) => (
          <Item key={module.name} title={module.name}>
            {module.body}
          </Item>
        ))}
      </Grid>
    </Section>
  );
}

export function SupportInfrastructure() {
  return (
    <Section
      id="support"
      eyebrow="Support infrastructure"
      title="Support for people, structured as milestones."
      lede="INVESTIO does not sell securities, does not promise returns and does not estimate financial outcomes. It models sponsorship, grants and milestone support, released against verified completion, with a published state machine and first-class disputes."
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-6">
          <h3 className="text-sm font-semibold">What it models</h3>
          <ul className="mt-3 space-y-2 text-sm text-[var(--color-ink-secondary)]">
            <li>Sponsorship and grants</li>
            <li>Milestone-based support tranches</li>
            <li>In-kind and advisory support</li>
            <li>Mentorship as non-financial support</li>
          </ul>
        </div>
        <div className="card p-6">
          <h3 className="text-sm font-semibold">What it deliberately excludes</h3>
          <ul className="mt-3 space-y-2 text-sm text-[var(--color-ink-secondary)]">
            <li>Equity, ownership or share instruments</li>
            <li>Promised or projected returns of any kind</li>
            <li>Secondary trading of support instruments</li>
            <li>Any automated decision about money</li>
          </ul>
        </div>
        <div className="card p-6">
          <h3 className="text-sm font-semibold">Release rules</h3>
          <p className="mt-3 text-sm leading-relaxed text-[var(--color-ink-secondary)]">
            A tranche unlocks only when its milestone is complete and verified, and a milestone can
            only be verified when evidence exists. Illegal state transitions are rejected by the
            database layer, not just the UI.
          </p>
        </div>
      </div>
    </Section>
  );
}
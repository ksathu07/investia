import type { ReactNode } from 'react';

/**
 * Marketing section primitives.
 *
 * These components contain only presentation. Nothing here reads the database or
 * invents a statistic: the landing page explains how the system works, using the
 * system's own mechanics as the only numbers shown.
 */

export function Section({
  id,
  eyebrow,
  title,
  lede,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  lede?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t border-[var(--color-border-subtle)] py-24">
      <div className="mx-auto max-w-6xl px-6">
        <p className="label-caps">{eyebrow}</p>
        <h2
          id={`${id}-title`}
          className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl"
        >
          {title}
        </h2>
        {lede ? (
          <p className="mt-4 max-w-2xl text-pretty leading-relaxed text-[var(--color-ink-secondary)]">
            {lede}
          </p>
        ) : null}
        <div className="mt-12">{children}</div>
      </div>
    </section>
  );
}

export function Grid({
  cols = 3,
  children,
}: {
  cols?: 2 | 3 | 4;
  children: ReactNode;
}) {
  const map = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' };
  return <div className={`grid gap-4 ${map[cols]}`}>{children}</div>;
}

export function Item({
  title,
  children,
  index,
}: {
  title: string;
  children: ReactNode;
  index?: number;
}) {
  return (
    <article className="card card-interactive p-6">
      {index !== undefined ? (
        <span className="tabular text-xs text-[var(--color-ink-faint)]">
          {String(index).padStart(2, '0')}
        </span>
      ) : null}
      <h3 className="mt-2 text-base font-semibold">{title}</h3>
      <div className="mt-3 text-sm leading-relaxed text-[var(--color-ink-secondary)]">{children}</div>
    </article>
  );
}

const PROBLEMS = [
  {
    title: 'Credentials without evidence',
    body: 'A grade, a title or a self-described skill carries no information about what a person can actually build. Resumes describe history; they do not demonstrate current capability.',
  },
  {
    title: 'Signal collapse into a single number',
    body: 'Ranking people with one score hides the shape of their evidence. A composite number cannot distinguish consistent execution from rapid growth, and it rewards whichever signal is easiest to measure.',
  },
  {
    title: 'Academic bias masquerading as merit',
    body: 'Treating grades as potential systematically under-reads people who learn by building. Execution, curiosity and iteration are evidence too — and they are routinely discarded.',
  },
  {
    title: 'Trust asserted instead of demonstrated',
    body: 'Anyone can claim a skill. Without an evidence trail and a verification ladder, every claim has the same weight, so a claim means nothing.',
  },
  {
    title: 'Support with no delivery mechanism',
    body: 'Goodwill does not survive without structure. Support tied to verifiable milestones creates accountability; support without conditions is just donation.',
  },
  {
    title: 'Advice that cannot be checked',
    body: 'Generic recommendations feel productive and change nothing. Advice is only useful when it is grounded in the person’s own data and states what it does not know.',
  },
];

export function ProblemStatement() {
  return (
    <Section
      id="problem"
      eyebrow="Problem"
      title="Talent discovery fails on evidence, not on ambition."
      lede="Most platforms measure proxies — credentials, followers, self-reported keywords — then present the result as a judgement about a person. INVESTIO treats that as the core problem to solve."
    >
      <Grid cols={3}>
        {PROBLEMS.map((problem, index) => (
          <Item key={problem.title} title={problem.title} index={index + 1}>
            {problem.body}
          </Item>
        ))}
      </Grid>
    </Section>
  );
}

const SOLUTIONS = [
  {
    title: 'Evidence store',
    body: 'Every claim — a skill, a milestone, a certification — links to a concrete artefact: a repository, a deployment, an assessment result, a mentor review. Claims without evidence are labelled as self-reported, permanently.',
  },
  {
    title: 'Human Potential Engine',
    body: 'Thirteen dimensions, each scored from measurable signals, each stored with its exact formula, evidence list and confidence. No composite verdict, no probability of an outcome.',
  },
  {
    title: 'Evidence-grounded AI Twin',
    body: 'A versioned, structured knowledge model of a person’s work. It answers questions about a profile using only data that profile actually contains, and cites the evidence for every statement.',
  },
  {
    title: 'Project intelligence',
    body: 'Projects are modelled as problems and milestones, not as blurbs. Progress is derived from real milestone state, and health insights point at the specific milestone that is blocking.',
  },
  {
    title: 'Verification ladder',
    body: 'Six trust states from unverified through mentor and organization verification. Review decisions are an append-only ledger, so any claim’s trust level can be reconstructed and challenged.',
  },
  {
    title: 'Milestone-based support',
    body: 'Support is released against verified milestone completion, not elapsed time or self-declaration. Disputes are first-class, and the state machine is public.',
  },
];

export function SolutionOverview() {
  return (
    <Section
      id="solution"
      eyebrow="Solution"
      title="Evidence first. Intelligence second. Claims last."
      lede="The platform is built in one direction only: raw activity produces evidence, evidence feeds analysis, analysis produces explainable claims, and every claim can be traced back to where it came from."
    >
      <Grid cols={3}>
        {SOLUTIONS.map((solution) => (
          <Item key={solution.title} title={solution.title}>
            {solution.body}
          </Item>
        ))}
      </Grid>
    </Section>
  );
}

const STEPS = [
  { title: 'A person signs up', body: 'Talent, investor, mentor or organization. The profile starts empty, and the system says so rather than inventing a persona.' },
  { title: 'They build the record', body: 'Projects with milestones, skills with levels, logged learning, education, experience, achievements, goals. Every entry is either evidence-backed or explicitly self-reported.' },
  { title: 'Documents are analysed, not trusted', body: 'A CV is parsed into structured proposals. Nothing enters the profile until the person reviews each extracted field and accepts it.' },
  { title: 'Evidence is attached', body: 'Links, repositories, deployments, assessments and mentor reviews become evidence rows. Verification requests move claims up the trust ladder.' },
  { title: 'The engine analyses', body: 'Thirteen dimensions are computed deterministically from measurable signals, each with confidence derived from evidence volume, recency and verification.' },
  { title: 'The twin explains', body: 'The AI Twin answers questions grounded in that data — what to learn next, which project to build, which evidence supports a strength — and states its uncertainty.' },
  { title: 'People act on it', body: 'Mentorship matches, opportunities, milestone support. Each recommendation carries the reasons it exists, so a person can reject it.' },
];

export function HowItWorks() {
  return (
    <Section
      id="how-it-works"
      eyebrow="How it works"
      title="Seven steps, in a fixed order."
      lede="The order matters. Intelligence is downstream of evidence, and support is downstream of verification — so the system cannot skip the parts that make its conclusions trustworthy."
    >
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((step, index) => (
          <li key={step.title} className="card p-5">
            <span className="tabular text-xs text-[var(--color-accent)]">
              {String(index + 1).padStart(2, '0')}
            </span>
            <h3 className="mt-2 text-sm font-semibold">{step.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-ink-secondary)]">{step.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

const JOURNEY = [
  { phase: 'Month 0', title: 'Empty profile', body: 'No projects, no verified skills. The dashboard shows data completeness rather than a flattering score, and the twin says it has insufficient evidence. This is the honest starting state.' },
  { phase: 'Months 1–3', title: 'Execution evidence', body: 'Three projects, each with milestones that move. Milestone completion and repository artefacts produce the first evidence rows. Growth velocity is measurable because activity has a start date.' },
  { phase: 'Months 4–6', title: 'Verification', body: 'A mentor reviews a project and leaves structured feedback. Two certifications are uploaded and verified. The trust ladder now distinguishes what is asserted from what is checked.' },
  { phase: 'Months 7–12', title: 'Pattern recognition', body: 'Cross-referencing execution, velocity and mentor-observed dimensions reveals a pattern — for example high execution combined with high learning velocity — with counter-evidence listed alongside it.' },
  { phase: 'Ongoing', title: 'Support against milestones', body: 'A campaign funds the next milestone, not the person’s general worth. Funds release when the milestone is verified, and the supporter sees exactly which evidence triggered release.' },
];

export function TalentJourney() {
  return (
    <Section
      id="journey"
      eyebrow="Example talent journey"
      title="What the record looks like over a year."
      lede="A composite illustration of how the system is meant to behave. It describes mechanism, not an outcome — no step here promises a job, an admission or a return."
    >
      <ol className="space-y-3">
        {JOURNEY.map((entry) => (
          <li key={entry.phase} className="card grid gap-4 p-6 sm:grid-cols-[140px_1fr]">
            <div>
              <p className="tabular text-sm font-semibold text-[var(--color-accent)]">{entry.phase}</p>
              <p className="mt-1 text-xs text-[var(--color-ink-faint)]">Illustrative</p>
            </div>
            <div>
              <h3 className="text-sm font-semibold">{entry.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-ink-secondary)]">
                {entry.body}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
  );
}

const PIPELINE = [
  { step: 'Person', detail: 'Profile data entered and owned by the user' },
  { step: 'Evidence', detail: 'Each claim linked to an artefact or assessment' },
  { step: 'Potential intelligence', detail: 'Thirteen dimensions, transparent formulas' },
  { step: 'Projects and skills', detail: 'Progress measured from real milestone state' },
  { step: 'Verification', detail: 'Trust level derived from an append-only ledger' },
  { step: 'Mentorship and opportunities', detail: 'Matches that explain why they exist' },
  { step: 'Support', detail: 'Released against verified milestones' },
  { step: 'Measurable progress', detail: 'New evidence, new dimensions, visible deltas' },
];

export function EvidencePipeline() {
  return (
    <Section
      id="pipeline"
      eyebrow="The pipeline"
      title="One direction of travel. No shortcuts."
      lede="Each stage depends on the previous one. This is why INVESTIO refuses to produce an assessment from an empty profile — there is nothing to reduce uncertainty with."
    >
      <ol className="flex flex-wrap items-center gap-2">
        {PIPELINE.map((node, index) => (
          <li key={node.step} className="flex items-center gap-2">
            <div className="card px-4 py-3">
              <p className="text-sm font-semibold">{node.step}</p>
              <p className="mt-1 text-xs text-[var(--color-ink-muted)]">{node.detail}</p>
            </div>
            {index < PIPELINE.length - 1 ? (
              <span aria-hidden="true" className="text-[var(--color-ink-faint)]">
                →
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </Section>
  );
}

export function ClosingCta() {
  return (
    <Section id="cta" eyebrow="Get started" title="Build a record that can be checked.">
      <div className="card p-8">
        <p className="max-w-2xl leading-relaxed text-[var(--color-ink-secondary)]">
          Create a profile, add your projects and skills, and the platform will show you exactly how
          much of it is evidence-backed. Nothing is scored until there is something to score, and
          nothing is claimed that you cannot see the source for.
        </p>
        <div className="mt-8 flex flex-wrap gap-4">
          <a
            href="/register"
            className="rounded-lg bg-[var(--color-accent)] px-6 py-3 text-sm font-semibold text-[var(--color-surface-0)] transition hover:bg-[var(--color-accent-strong)]"
          >
            Create your profile
          </a>
          <a
            href="/login"
            className="rounded-lg border border-[var(--color-border-strong)] px-6 py-3 text-sm font-semibold transition hover:bg-[var(--color-surface-2)]"
          >
            Sign in
          </a>
        </div>
      </div>
    </Section>
  );
}
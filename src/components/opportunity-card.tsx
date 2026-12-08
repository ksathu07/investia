'use client';

export interface OpportunityCardProps {
  match: {
    opportunityId: string;
    score: number;
    confidence: 'LOW' | 'MEDIUM' | 'HIGH';
    reasons: { kind: string; detail: string }[];
    matchedSkillSlugs: string[];
    missingSkillSlugs: string[];
    limitations: string[];
    evidenceRefs: string[];
  };
}

/**
 * Opportunity result card.
 *
 * Shows match quality with transparent reasoning. No "apply now" urgency tactics.
 * The candidate decides if the match is worth pursuing.
 */
export function OpportunityCard({ match }: OpportunityCardProps) {
  return (
    <article className="card p-4 h-full flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-medium text-sm flex-1">Opportunity #{match.opportunityId.slice(0, 8)}</h3>
        <span className={`shrink-0 text-xs px-2 py-0.5 rounded ${['HIGH', 'MEDIUM'].includes(match.confidence) ? 'bg-[var(--color-trust-mentor)]/15 text-[var(--color-trust-mentor)]' : 'bg-[var(--color-caution)]/15 text-[var(--color-caution)]'}`}>
          {match.confidence}
        </span>
      </div>

      <p className="mt-2 text-sm text-[var(--color-ink-secondary)] line-clamp-2">
        {match.reasons.map((r) => r.detail).join('; ')}
      </p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {match.matchedSkillSlugs.slice(0, 3).map((slug) => (
          <span
            key={slug}
            className="text-xs px-2 py-0.5 rounded bg-[var(--color-trust-mentor)]/15 text-[var(--color-trust-mentor)]"
          >
            {slug}
          </span>
        ))}
        {match.matchedSkillSlugs.length > 3 && (
          <span className="text-xs text-[var(--color-ink-muted)]">
            +{match.matchedSkillSlugs.length - 3} more
          </span>
        )}
      </div>

      {match.missingSkillSlugs.length > 0 && (
        <p className="mt-2 text-xs text-[var(--color-caution)]">
          Missing: {match.missingSkillSlugs.slice(0, 3).join(', ')}
          {match.missingSkillSlugs.length > 3 ? '…' : ''}
        </p>
      )}

      {match.limitations.length > 0 && (
        <p className="mt-2 text-xs text-[var(--color-caution)]">
          {match.limitations[0]}
        </p>
      )}

      <div className="mt-4 flex items-center justify-between pt-3 border-t border-[var(--color-border-subtle)]">
        <span className="text-xs text-[var(--color-ink-muted)]">
          {match.confidence} · {Math.round(match.score * 100)}% match
        </span>
        <a
          href={`/opportunities/${match.opportunityId}`}
          className="text-xs font-medium text-[var(--color-accent)] underline underline-offset-2 hover:no-underline"
        >
          View details
        </a>
      </div>
    </article>
  );
}
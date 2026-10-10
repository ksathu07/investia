import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  LimitationNote,
  ProvenanceSplit,
  TrustBadge,
  Unmeasured,
  isTrustLevel,
} from '@/components/trust';

/**
 * These components carry product rules, not decoration.
 *
 * Each test below pins a rule that would otherwise fail silently: a trust level that
 * collapses to a boolean, a provenance bar whose weaker segments go grey, a "—" standing in
 * for both "no data" and "measured zero". None of those break anything. All of them are the
 * product arguing against itself in the one place users actually look.
 */

describe('trust levels stay distinct', () => {
  it('names the level in text, not just in colour', () => {
    render(<TrustBadge level="MENTOR_VERIFIED" />);
    // A dot is decorative. The level is the information, and colour alone fails a
    // colour-blind reader and a screen reader both.
    expect(screen.getByText('Mentor verified')).toBeInTheDocument();
  });

  it('tells an assistive technology what the level means', () => {
    render(<TrustBadge level="SELF_REPORTED" />);
    expect(
      screen.getByText(/Your own description of this\. Nobody else has checked it\./),
    ).toBeInTheDocument();
  });

  it('shows a self-reported claim rather than hiding it', () => {
    render(<TrustBadge level="SELF_REPORTED" />);
    // Somebody whose work nobody checked is still somebody whose work exists. Greying it out
    // or omitting it says unverified means does-not-count.
    expect(screen.getByText('Self-reported')).toBeInTheDocument();
  });

  it('distinguishes document-checked from mentor-verified', () => {
    const { unmount } = render(<TrustBadge level="DOCUMENT_VERIFIED" />);
    expect(screen.getByText('Document checked')).toBeInTheDocument();
    unmount();

    render(<TrustBadge level="MENTOR_VERIFIED" />);
    expect(screen.getByText('Mentor verified')).toBeInTheDocument();
  });

  it('shows a rejected claim as rejected rather than as absent', () => {
    render(<TrustBadge level="REJECTED" />);
    expect(screen.getByText('Not accepted')).toBeInTheDocument();
  });

  it('falls back to unverified for a level it does not recognise', () => {
    // Defaulting *upward* would be the dangerous direction to fail in: a new status added
    // elsewhere would render as trusted.
    render(<TrustBadge level="TOTALLY_MADE_UP" />);
    expect(screen.getByText('Unverified')).toBeInTheDocument();
  });

  it('attaches the badge to what was checked', () => {
    render(<TrustBadge level="MENTOR_VERIFIED" subject="API design" />);
    // "Mentor verified" alone is a statement about a person; with the subject it is a
    // statement about a claim.
    expect(screen.getByText('API design')).toBeInTheDocument();
  });

  it('knows exactly which levels exist', () => {
    expect(isTrustLevel('MENTOR_VERIFIED')).toBe(true);
    expect(isTrustLevel('approved')).toBe(false);
  });
});

describe('the provenance split does not editorialize', () => {
  it('labels every segment', () => {
    render(
      <ProvenanceSplit total={10} selfReported={7} verified={3} noun="skill claims" />,
    );
    // A bar with one colour and the rest grey reads as "the coloured part is the real one".
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('checked by somebody else')).toBeInTheDocument();
    expect(screen.getByText('your own claim')).toBeInTheDocument();
  });

  it('says the proportion in words as well as showing it', () => {
    render(<ProvenanceSplit total={10} selfReported={7} verified={3} noun="skill claims" />);
    expect(screen.getByText(/3 of 10 skill claims have been checked by somebody else\./)).toBeInTheDocument();
  });

  it('says plainly when nothing has been checked', () => {
    render(<ProvenanceSplit total={4} selfReported={4} verified={0} noun="skill claims" />);
    // The most important sentence on the component, and the one a green bar would hide.
    expect(screen.getByText(/None of these skill claims has been checked by anybody else yet\./)).toBeInTheDocument();
  });

  it('keeps a rejected segment visible rather than folding it into the rest', () => {
    render(
      <ProvenanceSplit total={5} selfReported={2} verified={2} rejected={1} noun="claims" />,
    );
    // Rejected work is still a fact about somebody's record. Folding it into "the rest"
    // would make a rejected claim look merely unexamined.
    expect(screen.getByText('not accepted')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('does not repeat each label for a screen reader', () => {
    render(<ProvenanceSplit total={10} selfReported={7} verified={3} noun="skill claims" />);
    // An earlier version carried the label three times: once in the bar's aria-label, once
    // in an sr-only term, once visibly. A screen reader announced each one three times.
    expect(screen.getAllByText('checked by somebody else')).toHaveLength(1);
  });

  it('says nothing is claimed when the record is empty', () => {
    render(<ProvenanceSplit total={0} selfReported={0} verified={0} noun="skill claims" />);
    expect(screen.getByText(/No skill claims yet\./)).toBeInTheDocument();
  });

  it('describes the whole bar for a screen reader, not just its parts', () => {
    render(<ProvenanceSplit total={4} selfReported={3} verified={1} noun="projects" />);
    expect(
      screen.getByRole('img', { name: /1 projects — checked by somebody else; 3 projects/ }),
    ).toBeInTheDocument();
  });
});

describe('limitations travel with the number', () => {
  it('renders the caveat rather than expecting it to be remembered', () => {
    render(<LimitationNote>This measures overlap with stated requirements.</LimitationNote>);
    // A bare percentage with no caveat is the failure mode this repository has been arguing
    // against since Phase 0. Making it a component means it cannot be left off by accident.
    expect(
      screen.getByText('This measures overlap with stated requirements.'),
    ).toBeInTheDocument();
  });
});

describe('unmeasured is not zero', () => {
  it('says so, and says why', () => {
    render(<Unmeasured reason="no projects recorded" />);
    expect(screen.getByText('Not measured')).toBeInTheDocument();
    expect(screen.getByText(/There is no projects recorded\./)).toBeInTheDocument();
  });

  it('never renders as a numeral', () => {
    const { container } = render(<Unmeasured />);
    // The whole point: a dimension nobody could measure must not read as a dimension that
    // measured zero.
    expect(container.textContent).not.toMatch(/\b0\b/);
    expect(container.textContent).not.toMatch(/—/);
  });
});
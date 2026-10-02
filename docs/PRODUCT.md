# INVESTIO — Product

**PEOPLE INVESTING IN PEOPLE.**

An intelligent infrastructure for discovering, developing, verifying and supporting human potential.

> INVESTIO is not a betting platform, a donation platform, a generic crowdfunding site, a job board,
> a social network, or an AI horoscope. It does not predict people's futures and does not estimate
> financial returns.

---

## 1. The problem with talent discovery

Most platforms measure proxies — credentials, followers, self-reported keywords — then present the
result as a judgement about a person. Three failures follow:

1. **Credentials are not capability.** A degree, a job title or a listed skill says nothing about
   what someone can currently build.
2. **A single score hides the shape of the evidence.** It cannot distinguish *consistent execution*
   from *rapid growth*, and it rewards whichever signal is easiest to measure.
3. **Academic bias is treated as merit.** Ranking by grades systematically under-reads people who
   learn by building.

The last point is the sharpest. Person A has a 9.4 CGPA, one project and moderate learning velocity.
Person B has a 7.1, six projects, high velocity and strong execution. Any system that ranks A above
B is reading the proxy, not the person. INVESTIO must recognise both patterns — and must never assume
high grades mean high potential, or that low grades mean low potential.

---

## 2. The pipeline

```
PERSON → EVIDENCE → HUMAN POTENTIAL INTELLIGENCE → PROJECTS / SKILLS / GROWTH
       → VERIFICATION → MENTORSHIP / OPPORTUNITIES / SUPPORT → MEASIBLE PROGRESS
```

Every subsystem serves this direction of travel. A stage that cannot be reached because the previous
one is missing must say so — the system reports **insufficient evidence** rather than producing a
confident-looking answer from nothing.

---

## 3. Principles

| # | Principle | What it rules out |
| --- | --- | --- |
| 1 | Evidence before intelligence | Scores from an empty profile |
| 2 | Inspectable reasoning | Black-box verdicts |
| 3 | Uncertainty is stated, not hidden | Confident answers built on nothing |
| 4 | Grades are one weak signal | Academic ranking |
| 5 | The user controls their record | Silent profile writes from extracted documents |
| 6 | Claims can always be traced | AI statements without evidence references |
| 7 | Support is structured, not promissory | ROI claims, equity, securities |
| 8 | Nothing is faked | Invented statistics, fake testimonials, decorative charts |

---

## 4. Roles

| Role | Who | Primary value |
| --- | --- | --- |
| `TALENT` | People building career, projects and skills | A verifiable record and growth intelligence |
| `INVESTOR` | People supporting human potential | Evidence-based discovery and milestone support |
| `MENTOR` | Experienced people mentoring talent | Structured feedback that becomes citable evidence |
| `ORGANIZATION` | Companies, universities, incubators, institutions | Opportunity posting and third-party verification |
| `ADMIN` | Platform operators | Verification, moderation, analytics, security |

Roles are data. Adding a role is a seed change, not a code change (ADR-0007).

---

## 5. Modules

| Module | Purpose |
| --- | --- |
| **A. Authentication** | Registration, sessions, RBAC, account recovery |
| **B. User profile** | Identity, privacy, links, education, experience, achievements, goals |
| **C. AI Twin** | Versioned, evidence-grounded knowledge model of a person's work |
| **D. Human Potential Engine** | 13 transparent dimensions, multi-label pattern recognition |
| **E. Project intelligence** | Problem, solution, architecture, milestones, metrics, health |
| **F. Skill intelligence** | Curated taxonomy, self-declared levels, evidence counts |
| **G. Learning intelligence** | Logged-only velocity, progression, gaps, next skills |
| **H. Growth tracking** | Deltas over time, timelines, goal progress |
| **I. Opportunity network** | Internships, jobs, grants, competitions, research, collaboration |
| **J. Mentor network** | Expertise, availability, requests, sessions, feedback, reputation |
| **K. Trust & verification** | Evidence store, trust ladder, append-only verification ledger |
| **L. Support infrastructure** | Sponsorship, grants, milestone support, disputes |
| **M–P. Dashboards** | Role-specific command centres with real-data charts |
| **Q. AI career insights** | Grounded answers to "what should I learn next?" |
| **R. Notifications** | Event-driven, deduplicated, preference-aware |
| **S. Search & discovery** | Global search across people, projects, skills, mentors, opportunities |
| **T. Admin panel** | Verification queue, moderation, AI activity, audit logs, system health |
| **U. Analytics** | Platform metrics from the same tables the dashboards read |
| **V. Document intelligence** | CV/certificate parsing into reviewable proposals |
| **W. Recommendation engine** | Explainable matching — every recommendation says why |
| **X. Security & audit** | Authorization, rate limiting, validation, audit trail |

---

## 6. The trust ladder

Every claim carries an evidence status. Review decisions are appended to an immutable ledger, so
trust can always be reconstructed — including when it is revoked.

| State | Meaning |
| --- | --- |
| `UNVERIFIED` | No evidence attached |
| `SELF_REPORTED` | Stated by the owner — counted, but weighted as an assertion |
| `DOCUMENT_VERIFIED` | An uploaded artefact was checked |
| `SOURCE_VERIFIED` | Confirmed against an independent external source |
| `MENTOR_VERIFIED` | A mentor with relevant expertise reviewed the work |
| `ORGANIZATION_VERIFIED` | Confirmed by an employer, university or institution |

---

## 7. Support, not securities

The conceptual model is people → investment → human growth. The implementation models **support**,
because whether a given arrangement is legally a security depends on jurisdiction that has not been
established (ADR-0006).

- Financial investment is an explicit `FINANCIAL_INVESTMENT_DISABLED` state.
- Support releases against **verified milestone completion**, not elapsed time.
- No surface displays a guaranteed or projected return.
- A schema test asserts that equity, ownership, valuation, ROI and return columns never exist.

---

## 8. Design direction

Dark, dense, precise — an intelligence terminal rather than a social feed. Restrained accent colour;
monospace with tabular figures for numeric data. Premium, minimal, professional, information-dense,
trustworthy, responsive, accessible.

Primary navigation: **Dashboard · Discover · Projects · Mentors · Opportunities · AI Twin · Growth ·
Support · Messages · Profile**, plus **Admin** for administrators.

Two interaction rules that define the product:

- **Evidence is adjacent to every score.** "Show why" is a first-class interaction, not a tooltip.
- **No data means an empty state.** Never a decorative chart, never a fake number, never a
  placeholder that pretends to be a feature.

---

## 9. Implementation status

See the status table in [README.md](../README.md). Phases 0–2 are complete and verified; phases 3–14
are specified but not built. This document describes the intended product; it does not claim
shipped functionality.
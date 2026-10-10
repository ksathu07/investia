/**
 * Deterministic text extraction from an uploaded document.
 *
 * **Only plain text is extracted.** PDFs and DOCX are stored, attachable as evidence, and
 * reported as `UNSUPPORTED`. This is a deliberate refusal rather than a gap:
 *
 *  - There is no PDF or OOXML parser in the dependency tree, and the whole list is seven
 *    runtime packages. Adding one is a decision with its own maintenance and security
 *    surface, and it should be a decision rather than something a half-written regex
 *    extractor sneaks in.
 *  - A fragile extractor is worse than none *here specifically*. A CV that parses into
 *    mangled fragments would propose invented education and job history as if it had read
 *    them, and the user accepting those proposals would put false claims on their own
 *    profile. Failing loudly keeps the document usable for the thing it is genuinely good
 *    for — being examined by a human reviewer — and honest about the thing it is not.
 *
 * The parser is deterministic and inspectable: every proposed entity carries the exact line
 * it came from, so a user can check the extraction against the source rather than trusting it.
 */

export const PARSER_VERSION = 'plaintext-v1';

export interface ExtractedEntity {
  /** Machine-readable shape of the proposal. */
  kind: string;
  /** The proposed value, ready to be reviewed. */
  value: Record<string, unknown>;
  /**
   * 0..100. Deliberately narrow: this is "how sure is the pattern", never "how likely is
   * this true". A parser cannot have an opinion about truth.
   */
  confidence: number;
  /** The verbatim line this came from. The user must be able to check it. */
  evidenceText: string;
}

export interface ParseResult {
  text: string;
  entities: ExtractedEntity[];
  language: string | null;
  pageCount: number | null;
}

export class UnsupportedDocumentFormat extends Error {
  constructor(mime: string) {
    super(
      `Text extraction is not supported for ${mime}. The document is stored and can be attached ` +
        `as evidence for a reviewer to examine, but no profile fields will be proposed from it.`,
    );
    this.name = 'UnsupportedDocumentFormat';
  }
}

/** What this build can actually read. */
export function isExtractable(mime: string): boolean {
  return mime === 'text/plain';
}

/**
 * Degrees, and the words that mark a line as describing one.
 *
 * Kept short and literal on purpose. A wide "looks like education" heuristic is how a CV
 * gets a fabricated degree out of a line that happened to contain a date.
 */
const DEGREE_PATTERNS = [
  /\b(?:b\.?tech|bachelor|master|b\.?sc|m\.?sc|b\.?a|m\.?a|mba|bca|mca|ph\.?d|doctorate|diploma)\b/i,
  /\b(?:bs|ms)\s+in\s+[a-z]/i,
];

/** Company-ish and role-ish words. Same reasoning as the degree list. */
const ROLE_PATTERNS =
  /\b(?:engineer|developer|manager|analyst|designer|architect|consultant|scientist|researcher|lead|intern|director|officer|founder|specialist|associate)\b/i;

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

/** `Jan 2020 - Mar 2024`, `2019 – present`, `2021/2022`, and the usual punctuation damage. */
const RANGE_RE = new RegExp(
  `\\b((?:${MONTHS})\\.?\\s+)?(19|20)\\d{2}\\s*(?:-|–|—|to|until|through)\\s*(?:(present|current|now|ongoing)\\b|((?:${MONTHS})\\.?\\s+)?(19|20)\\d{2})`,
  'i',
);

/**
 * Propose structured entities from plain text.
 *
 * `knownSkills` is the platform's own skill catalogue rather than a free-text match, so a
 * proposal is always a skill the platform can actually store. That is also what keeps the
 * apply step honest: every accepted skill proposal maps to a real row.
 */
export function parsePlainText(text: string, knownSkills: readonly string[]): ParseResult {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 2);

  const entities: ExtractedEntity[] = [];
  const seen = new Set<string>();

  const push = (entity: ExtractedEntity): void => {
    const signature = `${entity.kind}:${JSON.stringify(entity.value)}`;
    if (seen.has(signature)) return;
    seen.add(signature);
    entities.push(entity);
  };

  for (const line of lines) {
    const range = RANGE_RE.exec(line);

    if (range) {
      const startYear = line.match(/(19|20)\d{2}/)?.[0] ?? null;
      const endRaw = range[3] ?? range[5] ?? null;
      const ongoing = endRaw !== null && /present|current|now|ongoing/i.test(endRaw);
      const endYear = ongoing
        ? null
        : (line.slice(line.lastIndexOf(endRaw ?? '', 0)).match(/(19|20)\d{2}/)?.[0] ?? null);

      const dates = {
        startDate: startYear ? `${startYear}-01-01` : null,
        endDate: ongoing ? null : endYear ? `${endYear}-12-31` : null,
        isOngoing: ongoing,
      };

      if (ROLE_PATTERNS.test(line)) {
        push({
          kind: 'experience',
          // The whole line, not a guessed job title: splitting "Senior Engineer, Acme" out
          // of the line is guessing, and a wrong job title on a profile is a wrong claim.
          value: { title: line, description: null, ...dates },
          // Lower than an education match: a date range next to a role word is suggestive,
          // not decisive.
          confidence: 45,
          evidenceText: line,
        });
      }

if (matchesAny(DEGREE_PATTERNS, line)) {
        push({
          kind: 'education',
          value: {
            institution: null,
            degree: line,
            fieldOfStudy: null,
            startDate: dates.startDate,
            endDate: dates.endDate,
          },
          confidence: 55,
          evidenceText: line,
        });
      }
    } else if (matchesAny(DEGREE_PATTERNS, line)) {
      push({
        kind: 'education',
        value: {
          institution: null,
          degree: line,
          fieldOfStudy: null,
          startDate: null,
          endDate: null,
        },
        confidence: 40,
        evidenceText: line,
      });
    }

    for (const slug of knownSkills) {
      const name = humanizeSkill(slug);
      // Word-boundary match on the human name, so "go" does not match inside "google".
      const pattern = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (!pattern.test(line)) continue;

      push({
        kind: 'skill',
        value: { slug, name },
        // A bare mention in a CV is a claim of familiarity, nothing more. Nothing here can
        // ever raise a skill's trust; only the verification workflow can.
        confidence: 35,
        evidenceText: line,
      });
    }
  }

  return { text, entities, language: detectLanguage(text), pageCount: null };
}

function humanizeSkill(slug: string): string {
  return slug.replace(/-/g, ' ');
}

function matchesAny(patterns: readonly RegExp[], line: string): boolean {
  return patterns.some((pattern) => pattern.test(line));
}

/**
 * A very small language guess.
 *
 * Enough to label an extraction, not enough to claim to know. Nothing downstream branches on
 * it, and `null` is a perfectly good answer.
 */
function detectLanguage(text: string): string | null {
  const sample = text.slice(0, 4_000);
  if (sample.length < 20) return null;
  if (/[\u4e00-\u9fff]/.test(sample)) return 'zh';
  if (/[\u0400-\u04ff]/.test(sample)) return 'ru';
  if (/[\u0600-\u06ff]/.test(sample)) return 'ar';
  if (/[\u3040-\u30ff\uac00-\ud7af]/.test(sample)) return 'ja';
  if (/[\u0e00-\u0e7f]/.test(sample)) return 'th';
  return 'en';
}
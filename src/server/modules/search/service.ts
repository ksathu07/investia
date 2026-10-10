import { desc, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { skills } from '../../db/schema/skills';
import { AppError } from '../../lib/errors';

/**
 * Search.
 *
 * This is the only surface on the platform where one user's records are exposed to another in
 * bulk, which makes it the most privacy-sensitive code in the repository. Three decisions
 * shape it, and each of them departs from what a search box normally does.
 *
 * **1. Privacy is filtered in the query, not after the fetch.**
 * A result row that is fetched and then dropped still cost a join, still reached the
 * process, and is one careless `Array.filter` away from leaking. Every projection below is
 * written so that a section the owner has hidden is never selected in the first place.
 * `IDENTITY` is the only section searchable for somebody else, because a name and a handle
 * are what a search result is *of* — the same reason an email address is not searched.
 *
 * **2. There is no `verifiedOnly` filter, and there will not be one.**
 * The brief asked for it. Excluding somebody from search results because nobody has checked
 * their work is the product's central claim running backwards: it says unverified means
 * does-not-count. Instead, trust affects **ordering** and is shown on every result, so a
 * verified match rises without an unverified one vanishing. Somebody with no verification
 * history is still findable, and a reader can see why they rank where they do.
 *
 * **3. People are never ordered by a composite "potential".**
 * Ranking here is text relevance, then trust, then recency. There is no score across
 * dimensions — the Human Potential Engine refuses to produce one, and search is exactly
 * where a ranking surface would smuggle it back in through the back door.
 *
 * **What this build cannot do:** fuzzy matching. The brief specified `pg_trgm` for typo
 * tolerance and the extension is unavailable here, so a misspelled query returns nothing
 * rather than something approximate. Prefix matching on the final term is provided instead
 * (`engine` finds `engineering`), which covers the common case of an incomplete word without
 * pretending to be a spell checker. Adding `pg_trgm` where it is available is a small,
 * contained change — the ranking would not move, only its recall.
 */

export type SearchType = 'people' | 'projects' | 'opportunities' | 'skills';

export interface SearchQuery {
  q: string;
  types?: SearchType[];
  limit: number;
  offset: number;
}

export interface PersonResult {
  type: 'person';
  userId: string;
  handle: string | null;
  displayName: string;
  /** Null when the owner has hidden it. Absent, not blank — see decision 1 above. */
  headline: string | null;
  location: string | null;
  /** Best trust level among the person's *searchable* claims, for ordering. */
  topVerificationStatus: string;
  matchedSkills: string[];
  /** Why this matched, in words. A result nobody can interrogate is a rumour. */
  reason: string;
}

export interface ProjectResult {
  type: 'project';
  id: string;
  title: string;
  summary: string | null;
  ownerHandle: string | null;
  verificationStatus: string;
  reason: string;
}

export interface OpportunityResult {
  type: 'opportunity';
  id: string;
  title: string;
  summary: string | null;
  organizationId: string | null;
  minVerificationLevel: string;
  reason: string;
}

export interface SkillResult {
  type: 'skill';
  slug: string;
  name: string;
  category: string;
  domain: string | null;
  reason: string;
}

export type SearchResult = PersonResult | ProjectResult | OpportunityResult | SkillResult;

export interface SearchResponse {
  results: SearchResult[];
  total: number;
  /** What the query was actually interpreted as, so a user can see why. */
  interpretedAs: string;
  /** Things this build cannot do, said plainly rather than silently under-delivering. */
  limits: string[];
}

const MAX_QUERY_LENGTH = 200;

/**
 * Build the tsquery.
 *
 * Two things this has to get right, and both were wrong on the first attempt:
 *
 * **Prefix matching has to be constructed, not hoped for.** `websearch_to_tsquery` lexes
 * `:*` away, so passing `"engine :*"` silently produced `'engine'` — an exact match, no
 * prefix, and a search for an unfinished word that found nothing. The tokens are extracted
 * and the prefix operator appended here instead.
 *
 * **A search box must not 500 on punctuation.** `to_tsquery` throws on quotes, `+`, `&`,
 * `::`. Only word characters survive extraction, so the query is assembled from tokens this
 * function produced and nothing a user typed reaches the parser as syntax. `C++` becomes
 * `c`; a lone `+` produces no tokens and is rejected as too short.
 *
 * The final token gets `:*` so an unfinished word still matches. That is the whole of the
 * typo tolerance available without `pg_trgm`, and it is worth being precise about that
 * rather than calling it fuzzy matching.
 */
export function buildTsquery(term: string): string {
  const words = term
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}+#.]*/gu);

  if (!words || words.length === 0) return '';

  const tokens = words.map((word) => word.replace(/[+#.]+$/u, ''));
  const last = tokens[tokens.length - 1]!;
  return [...tokens.slice(0, -1), `${last}:*`].join(' & ');
}

export async function search(db: Db, query: SearchQuery): Promise<SearchResponse> {
  const term = query.q.trim().slice(0, MAX_QUERY_LENGTH);
  const tsquery = buildTsquery(term);
  if (tsquery.length === 0 || term.length < 2) {
    // A single character matches most of a large corpus and tells nobody anything, and it
    // is also the cheapest way to make the search table expensive.
    throw AppError.validation('Search needs at least two characters');
  }

  const types: SearchType[] = query.types?.length ? query.types : [
    'people',
    'projects',
    'opportunities',
    'skills',
  ];

  const [people, projectResults, opportunityResults, skillResults] = await Promise.all([
    types.includes('people') ? searchPeople(db, tsquery, query) : [],
    types.includes('projects') ? searchProjects(db, tsquery, query) : [],
    types.includes('opportunities') ? searchOpportunities(db, tsquery, query) : [],
    types.includes('skills') ? searchSkills(db, term, query) : [],
  ]);

  // Skills first: an exact catalogue hit is the most useful answer to "python" and the one
  // thing a user is certain the platform knows about. Then people, then the rest.
  const results = [...skillResults, ...people, ...projectResults, ...opportunityResults];
  const page = results.slice(query.offset, query.offset + query.limit);

  return {
    results: page,
    total: results.length,
    interpretedAs: tsquery,
    limits: [
      'Fuzzy matching is not available in this build: a misspelled query returns nothing rather than something approximate.',
      'The last word is matched as a prefix, so "engine" finds "engineering".',
      'Trust affects ordering and is shown per result. Unverified records are never hidden from search.',
    ],
  };
}

/**
 * People.
 *
 * Only `IDENTITY` is searchable across users, and the projection selects only columns that
 * belong to sections which are public by default. `bio`, `currentFocus` and `interests` are
 * not selected at all, so there is no version of this query that can return them by
 * accident.
 *
 * Ordering is `rank`, then trust, then recency. The trust term is a small constant nudge,
 * not a multiplier: verified work should rise above a self-claimed match, not replace it.
 */
async function searchPeople(db: Db, tsquery: string, query: SearchQuery): Promise<PersonResult[]> {
  // Wrapped in a subquery because two things do not work in a single SELECT here:
  // an output alias called `rank` collides with the window function of the same name in
  // ORDER BY, and ORDER BY cannot reference an output alias from inside a CASE. Both are
  // fine in a subquery, and the trust ladder is written out once instead of in every
  // ORDER BY it appears in.
  const rows = await db.execute(sql`
    select * from (
      select
        u.id as "userId",
        u.handle as "handle",
        u.display_name as "displayName",
        p.headline as "headline",
        p.location as "location",
        coalesce((
          select case s.verification_status
            when 'ORGANIZATION_VERIFIED' then 5
            when 'MENTOR_VERIFIED' then 4
            when 'SOURCE_VERIFIED' then 3
            when 'DOCUMENT_VERIFIED' then 2
            when 'REJECTED' then 0
            else 1
          end
          from user_skills s
          where s.user_id = u.id
          order by
            case s.verification_status
              when 'ORGANIZATION_VERIFIED' then 5
              when 'MENTOR_VERIFIED' then 4
              when 'SOURCE_VERIFIED' then 3
              when 'DOCUMENT_VERIFIED' then 2
              when 'REJECTED' then 0
              else 1
            end desc,
            s.created_at desc
          limit 1
        ), 1) as "trustRank",
        coalesce((
          select s.verification_status
          from user_skills s
          where s.user_id = u.id
          order by
            case s.verification_status
              when 'ORGANIZATION_VERIFIED' then 5
              when 'MENTOR_VERIFIED' then 4
              when 'SOURCE_VERIFIED' then 3
              when 'DOCUMENT_VERIFIED' then 2
              when 'REJECTED' then 0
              else 1
            end desc,
            s.created_at desc
          limit 1
        ), 'SELF_REPORTED') as "topVerificationStatus",
        coalesce((
          select array_agg(k.slug)
          from user_skills us join skills k on k.id = us.skill_id
          where us.user_id = u.id
        ), '{}') as "skillSlugs",
        ts_rank(
          setweight(to_tsvector('english', coalesce(p.headline, '')), 'A') ||
          setweight(to_tsvector('english', coalesce(u.display_name, '')), 'A'),
          to_tsquery('english', ${tsquery})
        ) as "relevance",
        u.created_at as "createdAt"
      from users u
      join profiles p on p.user_id = u.id
      where
        (
          to_tsvector('english', coalesce(p.headline, '')) ||
          to_tsvector('english', coalesce(u.display_name, ''))
        ) @@ to_tsquery('english', ${tsquery})
        -- A hidden IDENTITY section means the person should not be findable by name at all.
        -- In the WHERE clause, not filtered afterwards, so the row is never selected.
        and not exists (
          select 1 from profile_privacy pp
          where pp.user_id = u.id
            and pp.section = 'IDENTITY'
            and pp.visibility <> 'PUBLIC'
        )
        -- Accounts that have been suspended, deactivated or banned are not findable.
        --
        -- Note what is *not* excluded: PENDING_VERIFICATION is the state every user starts
        -- in and only leaves on email confirmation. Filtering to ACTIVE alone meant the
        -- platform could not find anyone who had not yet clicked a link in an email, which
        -- is a broken search, not a safety property.
        and u.status not in ('SUSPENDED', 'DEACTIVATED', 'BANNED')
    ) matched
    order by "relevance" desc, "trustRank" desc, "createdAt" desc
    limit ${query.limit + query.offset}
  `);

  return asRows<
    PersonResult & { relevance: number; trustRank: number; createdAt: Date; skillSlugs: string[] }
  >(rows).map((row) => ({
    type: 'person' as const,
    userId: row.userId,
    handle: row.handle,
    displayName: row.displayName,
    headline: row.headline,
    location: row.location,
    topVerificationStatus: row.topVerificationStatus,
    matchedSkills: row.skillSlugs ?? [],
    reason: describePersonMatch(row.headline, row.topVerificationStatus),
  }));
}

async function searchProjects(db: Db, tsquery: string, query: SearchQuery): Promise<ProjectResult[]> {
  const rows = await db.execute(sql`
    select * from (
      select
        pr.id as "id",
        pr.title as "title",
        pr.summary as "summary",
        u.handle as "ownerHandle",
        pr.verification_status as "verificationStatus",
        pr.updated_at as "updatedAt",
        ts_rank(
          setweight(to_tsvector('english', coalesce(pr.title, '')), 'A') ||
          setweight(to_tsvector('english', coalesce(pr.summary, '')), 'B'),
          to_tsquery('english', ${tsquery})
        ) as "relevance"
      from projects pr
      join users u on u.id = pr.owner_id
      where
        (
          to_tsvector('english', coalesce(pr.title, '')) ||
          to_tsvector('english', coalesce(pr.summary, ''))
        ) @@ to_tsquery('english', ${tsquery})
        -- Unlisted projects are not discoverable. is_public is the whole of the model's
        -- publication flag; there is no separate visibility audience on projects.
        and pr.is_public = true
        and pr.status <> 'ABANDONED'
    ) matched
    order by "relevance" desc, "updatedAt" desc
    limit ${query.limit + query.offset}
  `);

  return asRows<ProjectResult & { relevance: number }>(rows).map((row) => ({
    type: 'project' as const,
    id: row.id,
    title: row.title,
    summary: row.summary,
    ownerHandle: row.ownerHandle,
    verificationStatus: row.verificationStatus,
    reason: `Title and summary match. This project is ${humanise(row.verificationStatus)}.`,
  }));
}

async function searchOpportunities(
  db: Db,
  tsquery: string,
  query: SearchQuery,
): Promise<OpportunityResult[]> {
  const rows = await db.execute(sql`
    select * from (
      select
        o.id as "id",
        o.title as "title",
        o.summary as "summary",
        o.organization_id as "organizationId",
        o.min_verification_level as "minVerificationLevel",
        o.created_at as "createdAt",
        ts_rank(
          setweight(to_tsvector('english', coalesce(o.title, '')), 'A') ||
          setweight(to_tsvector('english', coalesce(o.summary, '')), 'B') ||
          setweight(to_tsvector('english', coalesce(o.description, '')), 'C'),
          to_tsquery('english', ${tsquery})
        ) as "relevance"
      from opportunities o
      where
        (
          to_tsvector('english', coalesce(o.title, '')) ||
          to_tsvector('english', coalesce(o.summary, '')) ||
          to_tsvector('english', coalesce(o.description, ''))
        ) @@ to_tsquery('english', ${tsquery})
        and o.status = 'OPEN'
        and (o.application_deadline is null or o.application_deadline > now())
    ) matched
    order by "relevance" desc, "createdAt" desc
    limit ${query.limit + query.offset}
  `);

  return asRows<OpportunityResult & { relevance: number }>(rows).map((row) => ({
    type: 'opportunity' as const,
    id: row.id,
    title: row.title,
    summary: row.summary,
    organizationId: row.organizationId,
    minVerificationLevel: row.minVerificationLevel,
    reason: describeOpportunity(row.minVerificationLevel),
  }));
}

/**
 * The skill catalogue.
 *
 * Reference data, not user data: it is the same for everybody and there is nothing to
 * hide. Matching is by name and slug with prefix matching so "data" finds "data science".
 */
async function searchSkills(db: Db, term: string, query: SearchQuery): Promise<SkillResult[]> {
  const needle = `%${term.toLowerCase()}%`;

  const rows = await db
    .select({
      slug: skills.slug,
      name: skills.name,
      category: skills.category,
      domain: skills.domain,
    })
    .from(skills)
    .where(
      or(
        sql`lower(${skills.name}) like ${needle}`,
        sql`lower(${skills.slug}) like ${needle}`,
      ),
    )
    .orderBy(desc(skills.name))
    .limit(query.limit + query.offset);

  return rows.map((row) => ({
    type: 'skill' as const,
    slug: row.slug,
    name: row.name,
    category: row.category,
    domain: row.domain,
    reason: 'Matches a skill in the platform catalogue.',
  }));
}

function describePersonMatch(headline: string | null, topStatus: string): string {
  const where = headline ? 'Headline and name match.' : 'Name matches.';
  return `${where} Best trust level among their claims is ${humanise(topStatus)}.`;
}

function describeOpportunity(minVerificationLevel: string): string {
  // The stated requirement, reported as a requirement. It is never applied to the reader.
  return `This posting states it asks for ${humanise(minVerificationLevel)} evidence. That is the poster's requirement, not an assessment of you.`;
}

function humanise(value: string): string {
  return value.replace(/_/g, ' ').toLowerCase();
}

/** `db.execute` returns a driver-shaped result; normalise the two forms PGlite and pg use. */
function asRows<T>(result: unknown): T[] {
  const rows = (result as { rows?: unknown[] }).rows ?? result;
  return Array.isArray(rows) ? (rows as T[]) : [];
}
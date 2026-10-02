/**
 * Single entry point for the database schema.
 *
 * `drizzle.config.ts` points at this file for SQL generation, and
 * `src/server/db/client.ts` imports it at runtime. Keeping one barrel means a
 * module never has to know which physical file a table lives in.
 */

export * from './schema/enums';
export * from './schema/identity';
export * from './schema/documents';
export * from './schema/profile-content';
export * from './schema/skills';
export * from './schema/projects';
export * from './schema/trust';
export * from './schema/ai';
export * from './schema/mentorship';
export * from './schema/opportunities';
export * from './schema/support';
export * from './schema/comms';
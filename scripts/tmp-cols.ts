import { getDb } from "../src/server/db/client";
import { sql } from "drizzle-orm";

async function main(): Promise<void> {
  const db = await getDb();
  for (const t of ["users", "profiles", "projects", "profile_privacy", "opportunities"]) {
    const r = (await db.execute(sql.raw(
      `select column_name from information_schema.columns where table_name='${t}' order by ordinal_position`
    ))) as { rows?: { column_name: string }[] };
    console.log(t, "=>", (r.rows ?? []).map((x) => x.column_name).join(","));
  }
}

void main();

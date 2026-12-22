import type { ArtifactStore, StoragePorts } from "../../core/ports/repositories.js";
import type { BatchStatement, SqlDriver, SqlParam } from "./driver.js";
import { createLeadAuditRepos } from "./repos/lead-audit-repo.js";
import { createOperatorOAuthRepos } from "./repos/operator-oauth-repo.js";
import { createOutreachCrmRepos } from "./repos/outreach-crm-repo.js";

export type { BatchStatement, SqlDriver, SqlParam };
export { safeJsonParse } from "./driver.js";

export function buildSqlStoragePorts(
  db: SqlDriver,
  artifacts: ArtifactStore,
  backfillFn?: (outputDir?: string) => Promise<number>,
): StoragePorts {
  const now = () => new Date().toISOString();

  return {
    ...createOperatorOAuthRepos(db, now),
    ...createLeadAuditRepos(db, now, backfillFn),
    ...createOutreachCrmRepos(db, now),
    artifacts,
    async close() {
      await db.close?.();
    },
  };
}

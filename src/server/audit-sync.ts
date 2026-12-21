import fsp from "node:fs/promises";
import path from "node:path";
import type { AuditRecord, LeadRecord, StoragePorts } from "../core/ports/repositories.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import {
  syncCompletedAuditToPorts as syncCompletedAuditCore,
  type SyncCompletedAuditOptions,
} from "../outreach/crm-sync-logic.js";
import { loadPromptFile } from "../prompts/prompt-loader.js";
import { recordApiUsage } from "../utils/usage-tracker.js";

export * from "../outreach/crm-sync-logic.js";

export async function syncCompletedAuditToPorts(
  ports: StoragePorts,
  report: FullAuditReport,
  options: SyncCompletedAuditOptions = {},
): Promise<{ lead: LeadRecord; audit: AuditRecord }> {
  const domain = report.stage1.target.registrableDomain;
  const outDir = path.resolve(options.outputDir ?? path.resolve(process.cwd(), "output"));

  const result = await syncCompletedAuditCore(ports, report, {
    ...options,
    email1PromptTemplate:
      options.email1PromptTemplate ?? loadPromptFile("05-outreach-email1.txt"),
    onGeminiUsage:
      options.onGeminiUsage ??
      (async (units) => {
        await recordApiUsage("geminiCalls", units).catch(() => {});
      }),
  });

  // Record PDF + screenshot artifacts if present in Node.js ./output/
  const existingArtifacts = await ports.audits.listArtifacts(result.audit.id);
  const existingKinds = new Set(existingArtifacts.map((a) => a.kind));
  const artifactCandidates: Array<{
    kind:
      | "brief_pdf"
      | "dossier_pdf"
      | "desktop_hero"
      | "mobile_hero"
      | "desktop_annotated"
      | "mobile_annotated"
      | "competitor1_desktop";
    relPath: string;
    mimeType: string;
  }> = [
    { kind: "brief_pdf", relPath: `${domain}-executive-brief.pdf`, mimeType: "application/pdf" },
    { kind: "dossier_pdf", relPath: `${domain}-full-dossier.pdf`, mimeType: "application/pdf" },
    { kind: "desktop_hero", relPath: path.join(`${domain}-assets`, "desktop-hero.jpg"), mimeType: "image/jpeg" },
    { kind: "mobile_hero", relPath: path.join(`${domain}-assets`, "mobile-hero.jpg"), mimeType: "image/jpeg" },
    { kind: "desktop_annotated", relPath: path.join(`${domain}-assets`, "desktop-annotated.jpg"), mimeType: "image/jpeg" },
    { kind: "mobile_annotated", relPath: path.join(`${domain}-assets`, "mobile-annotated.jpg"), mimeType: "image/jpeg" },
    { kind: "competitor1_desktop", relPath: path.join(`${domain}-assets`, "competitor1-desktop.jpg"), mimeType: "image/jpeg" },
  ];

  for (const art of artifactCandidates) {
    if (existingKinds.has(art.kind)) continue;
    try {
      const st = await fsp.stat(path.join(outDir, art.relPath));
      if (st.isFile()) {
        await ports.audits.recordArtifact({
          auditId: result.audit.id,
          kind: art.kind,
          r2Key: art.relPath.replace(/\\/g, "/"),
          mimeType: art.mimeType,
          sizeBytes: st.size,
          pageCount: null,
          overflowCount: 0,
        });
      }
    } catch {
      // Optional file
    }
  }

  return result;
}

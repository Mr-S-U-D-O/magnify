import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import { writeFileAtomic } from "../utils/cache.js";

const SAFE_ID_REGEX = /^[a-zA-Z0-9._-]+$/;

export interface SavedAuditSummary {
  id: string;
  domain: string;
  auditedAt: string;
  targetQuery: string;
  country: string;
  healthScore: number;
  confidence: "high" | "medium" | "low";
  hasPdf: boolean;
  hasHtml: boolean;
  pageCount: number | null;
  overflowCount: number;
  warningsCount: number;
  competitorCount: number;
  // V3.0 summary fields
  clientDisplayName: string;
  v3Score: number;
  archetypeLabel: string | null;
  hasBriefPdf: boolean;
  hasDossierPdf: boolean;
  hasAssets: boolean;
  workflowStatus: "new" | "reviewed" | "brief_sent" | "dossier_sent" | "replied";
  workflowNote: string;
}

export function getOutputDir(overrideDir?: string): string {
  return overrideDir ?? path.resolve(process.cwd(), "output");
}

/**
 * Validates an audit slug ID strictly against path traversal.
 */
export function assertSafeAuditId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed || !SAFE_ID_REGEX.test(trimmed) || trimmed.includes("..")) {
    throw new PathTraversalError(`Invalid audit ID: "${id}"`);
  }
  return trimmed;
}

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathTraversalError";
  }
}

export function resolveAuditPaths(id: string, outputDir?: string): {
  id: string;
  jsonPath: string;
  htmlPath: string;
  pdfPath: string;
  briefPdfPath: string;
  briefHtmlPath: string;
  dossierPdfPath: string;
  dossierHtmlPath: string;
  assetsDir: string;
} {
  const safeId = assertSafeAuditId(id);
  const baseDir = path.resolve(getOutputDir(outputDir));
  const prefix = baseDir + path.sep;

  const ensureContained = (fileName: string): string => {
    const resolved = path.resolve(baseDir, fileName);
    if (!resolved.startsWith(prefix)) {
      throw new PathTraversalError(`Resolved path escapes output directory: "${fileName}"`);
    }
    return resolved;
  };

  return {
    id: safeId,
    jsonPath: ensureContained(`${safeId}-full.json`),
    htmlPath: ensureContained(`${safeId}-audit.html`),
    pdfPath: ensureContained(`${safeId}-audit.pdf`),
    briefPdfPath: ensureContained(`${safeId}-executive-brief.pdf`),
    briefHtmlPath: ensureContained(`${safeId}-executive-brief.html`),
    dossierPdfPath: ensureContained(`${safeId}-full-dossier.pdf`),
    dossierHtmlPath: ensureContained(`${safeId}-full-dossier.html`),
    assetsDir: ensureContained(`${safeId}-assets`),
  };
}

export async function listSavedAudits(outputDir?: string): Promise<SavedAuditSummary[]> {
  const baseDir = getOutputDir(outputDir);
  try {
    await fsp.mkdir(baseDir, { recursive: true });
    const entries = await fsp.readdir(baseDir);
    const fullFiles = entries.filter((f) => f.endsWith("-full.json"));

    const summaries: SavedAuditSummary[] = [];
    for (const fileName of fullFiles) {
      const id = fileName.slice(0, -"-full.json".length);
      if (!SAFE_ID_REGEX.test(id) || id.includes("..")) continue;
      try {
        const raw = await fsp.readFile(path.join(baseDir, fileName), "utf-8");
        const report = JSON.parse(raw) as FullAuditReport;
        if (!report?.stage1?.target?.registrableDomain || !report?.stage2?.query) continue;

        const pdfPath = path.join(baseDir, `${id}-audit.pdf`);
        const htmlPath = path.join(baseDir, `${id}-audit.html`);
        const briefPdfPath = path.join(baseDir, `${id}-executive-brief.pdf`);
        const dossierPdfPath = path.join(baseDir, `${id}-full-dossier.pdf`);
        const assetsDir = path.join(baseDir, `${id}-assets`);
        const hasPdf = fs.existsSync(pdfPath);
        const hasHtml = fs.existsSync(htmlPath);
        const hasBriefPdf = fs.existsSync(briefPdfPath);
        const hasDossierPdf = fs.existsSync(dossierPdfPath);
        const hasAssets = fs.existsSync(assetsDir);

        const clientDisplayName =
          report.stage4?.bundle?.v3?.clientDisplayName ??
          report.stage1.modules.uxCroBrand?.data?.brandProfile.businessName ??
          report.stage1.target.registrableDomain;
        const v3Score =
          report.v3HealthScore?.overallScore ??
          report.stage1.v3HealthScore?.overallScore ??
          report.stage1.healthScore.overallScore;
        const archetypeLabel = report.decisionEngine?.archetype.label ?? null;

        summaries.push({
          id,
          domain: report.stage1.target.registrableDomain,
          auditedAt: report.generatedAt,
          targetQuery: report.stage2.query.query,
          country: report.stage2.query.country,
          healthScore: report.stage1.healthScore.overallScore,
          confidence: report.stage1.healthScore.confidence,
          hasPdf: hasPdf || hasBriefPdf,
          hasHtml,
          pageCount: report.stage4?.pdf?.pageCount ?? (hasPdf ? 2 : null),
          overflowCount: report.stage4?.pdf?.overflowWarnings.length ?? 0,
          warningsCount: report.stage4?.warnings.length ?? 0,
          competitorCount: report.stage3?.competitors.length ?? 0,
          clientDisplayName,
          v3Score,
          archetypeLabel,
          hasBriefPdf,
          hasDossierPdf,
          hasAssets,
          workflowStatus: report.workflow?.status ?? "new",
          workflowNote: report.workflow?.note ?? "",
        });
      } catch {
        // Ignore malformed or partial JSON files
      }
    }

    summaries.sort((a, b) => Date.parse(b.auditedAt) - Date.parse(a.auditedAt));
    return summaries;
  } catch {
    return [];
  }
}

export async function loadSavedAudit(
  id: string,
  outputDir?: string,
): Promise<FullAuditReport | null> {
  const { jsonPath } = resolveAuditPaths(id, outputDir);
  try {
    const raw = await fsp.readFile(jsonPath, "utf-8");
    return JSON.parse(raw) as FullAuditReport;
  } catch {
    return null;
  }
}

export async function saveAuditReport(
  id: string,
  report: FullAuditReport,
  outputDir?: string,
): Promise<string> {
  const { jsonPath } = resolveAuditPaths(id, outputDir);
  await writeFileAtomic(jsonPath, JSON.stringify(report, null, 2));
  return jsonPath;
}

export async function deleteSavedAudit(
  id: string,
  outputDir?: string,
): Promise<{ deleted: boolean; id: string }> {
  const {
    id: safeId,
    jsonPath,
    htmlPath,
    pdfPath,
    briefPdfPath,
    briefHtmlPath,
    dossierPdfPath,
    dossierHtmlPath,
    assetsDir,
  } = resolveAuditPaths(id, outputDir);
  let existed = false;
  for (const filePath of [
    jsonPath,
    htmlPath,
    pdfPath,
    briefPdfPath,
    briefHtmlPath,
    dossierPdfPath,
    dossierHtmlPath,
  ]) {
    if (fs.existsSync(filePath)) {
      existed = true;
      await fsp.unlink(filePath).catch(() => {});
    }
  }
  if (fs.existsSync(assetsDir)) {
    existed = true;
    await fsp.rm(assetsDir, { recursive: true, force: true }).catch(() => {});
  }
  return { deleted: existed, id: safeId };
}

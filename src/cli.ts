import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import type { CompetitorMatrixRow } from "./orchestrator/competitor-benchmark.js";
import { runFullAudit, runStage4SynthesisAndPdf, type FullAuditReport } from "./orchestrator/full-audit.js";
import { runStage1Recon } from "./orchestrator/stage1.js";
import type { BusinessScope } from "./serp/types.js";
import type { ModuleResult, Stage1AuditReport } from "./types/audit.js";

interface CliArgs {
  url?: string;
  keyword?: string;
  city?: string;
  country: string;
  scope: BusinessScope;
  competitors?: string[];
  fullCompetitorPsi: boolean;
  stage1Only: boolean;
  noCache: boolean;
  skipVisuals: boolean;
  leanSerp: boolean;
  noPdf: boolean;
  pdfMode: "both" | "brief" | "dossier" | "none";
  noAi: boolean;
  pdfOut?: string;
  fromJson?: string;
  out?: string;
}

function stripQuotes(val: string): string {
  return val.replace(/^["']|["']$/g, "").trim();
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    country: "za",
    scope: "auto",
    fullCompetitorPsi: false,
    stage1Only: false,
    noCache: false,
    skipVisuals: false,
    leanSerp: false,
    noPdf: false,
    pdfMode: "both",
    noAi: false,
  };

  const readVal = (flag: string, i: number): [string | undefined, number] => {
    const token = argv[i]!;
    if (token.startsWith(`${flag}=`)) {
      return [stripQuotes(token.slice(flag.length + 1)), i];
    }
    if (token === flag && argv[i + 1]) {
      return [stripQuotes(argv[i + 1]!), i + 1];
    }
    return [undefined, i];
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--no-cache") {
      args.noCache = true;
    } else if (token === "--skip-visuals") {
      args.skipVisuals = true;
    } else if (token === "--lean-serp") {
      args.leanSerp = true;
    } else if (token === "--no-pdf") {
      args.noPdf = true;
      args.pdfMode = "none";
    } else if (token.startsWith("--pdf-mode")) {
      const [v, nextI] = readVal("--pdf-mode", i);
      if (v === "both" || v === "brief" || v === "dossier" || v === "none") {
        args.pdfMode = v;
        if (v === "none") args.noPdf = true;
      }
      i = nextI;
    } else if (token === "--no-ai") {
      args.noAi = true;
    } else if (token === "--stage1-only") {
      args.stage1Only = true;
    } else if (token === "--full-competitor-psi") {
      args.fullCompetitorPsi = true;
    } else if (token.startsWith("--url")) {
      const [v, nextI] = readVal("--url", i);
      if (v !== undefined) args.url = v;
      i = nextI;
    } else if (token.startsWith("--keyword")) {
      const [v, nextI] = readVal("--keyword", i);
      if (v !== undefined) args.keyword = v;
      i = nextI;
    } else if (token.startsWith("--city")) {
      const [v, nextI] = readVal("--city", i);
      if (v !== undefined) args.city = v;
      i = nextI;
    } else if (token.startsWith("--country")) {
      const [v, nextI] = readVal("--country", i);
      if (v !== undefined) args.country = v;
      i = nextI;
    } else if (token.startsWith("--scope")) {
      const [v, nextI] = readVal("--scope", i);
      if (v === "local" || v === "national_ecommerce" || v === "auto") {
        args.scope = v;
      }
      i = nextI;
    } else if (token.startsWith("--competitors")) {
      const [v, nextI] = readVal("--competitors", i);
      if (v !== undefined) {
        args.competitors = v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
      i = nextI;
    } else if (token.startsWith("--pdf-out")) {
      const [v, nextI] = readVal("--pdf-out", i);
      if (v !== undefined) args.pdfOut = v;
      i = nextI;
    } else if (token.startsWith("--from-json")) {
      const [v, nextI] = readVal("--from-json", i);
      if (v !== undefined) args.fromJson = v;
      i = nextI;
    } else if (token.startsWith("--out")) {
      const [v, nextI] = readVal("--out", i);
      if (v !== undefined) args.out = v;
      i = nextI;
    }
  }
  return args;
}

function badge(status: ModuleResult<unknown>["status"]): string {
  switch (status) {
    case "ok":
      return "[OK]   ";
    case "blocked":
      return "[BLOCK]";
    case "insufficient_data":
      return "[NODAT]";
    case "timeout":
      return "[TMOUT]";
    case "skipped":
      return "[SKIP] ";
    case "error":
      return "[ERR]  ";
  }
}

function printStage1Block(report: Stage1AuditReport): void {
  console.log("Stage 1 Modules:");
  for (const mod of Object.values(report.modules)) {
    const cacheTag = mod.fromCache ? " (cache)" : "";
    const detail = mod.reason ? ` — ${mod.reason}` : "";
    console.log(
      `  ${badge(mod.status)} ${mod.source.padEnd(20)} ${String(mod.durationMs).padStart(5)}ms${cacheTag}${detail}`,
    );
  }

  console.log(
    `\nHealth Score: ${report.healthScore.overallScore}/100 (Confidence: ${report.healthScore.confidence.toUpperCase()}, ${report.healthScore.availableWeightPercent}% weight available)`,
  );
  for (const pillar of Object.values(report.healthScore.pillarScores)) {
    const scoreStr = pillar.included && pillar.score !== null ? `${pillar.score}/100` : "EXCLUDED";
    console.log(
      `  - ${pillar.label.padEnd(26)} ${scoreStr.padStart(8)} (eff. weight ${pillar.effectiveWeight}%)`,
    );
  }
}

function padCell(val: string, width: number): string {
  return val.length >= width ? val.slice(0, width - 1) + "…" : val.padEnd(width);
}

function printCompetitorMatrix(rows: CompetitorMatrixRow[]): void {
  if (rows.length === 0) return;
  console.log("\nCompetitor Matrix:");
  const header =
    padCell("Domain", 24) +
    padCell("Role", 11) +
    padCell("G-Rank", 8) +
    padCell("PSI Mob", 14) +
    padCell("OPR", 12) +
    padCell("Sec", 12) +
    padCell("DMARC", 16) +
    padCell("Schema", 8) +
    padCell("Sitemap", 10);
  console.log(`  ${header}`);
  console.log(`  ${"-".repeat(header.length)}`);

  for (const r of rows) {
    const line =
      padCell(r.domain, 24) +
      padCell(r.role, 11) +
      padCell(r.googleRank !== null ? `#${r.googleRank}` : "N/A", 8) +
      padCell(r.mobilePerformance.display, 14) +
      padCell(r.openPageRank.display, 12) +
      padCell(r.securityGrade.display, 12) +
      padCell(r.dmarcStatus.display, 16) +
      padCell(r.hasLocalOrOrgSchema.display, 8) +
      padCell(`${r.sitemapUrlCount.display} (${r.daysSinceLastUpdate.display})`, 10);
    console.log(`  ${line}`);
  }
}

function printFullSummary(report: FullAuditReport, outPath: string): void {
  console.log("\n============================================================");
  console.log(`Magnify Full Audit — ${report.stage1.target.registrableDomain}`);
  console.log(`Target URL: ${report.stage1.target.normalizedUrl}`);
  console.log(`Total Time: ${(report.totalDurationMs / 1000).toFixed(2)}s`);
  console.log("============================================================\n");

  printStage1Block(report.stage1);

  const q = report.stage2.query;
  const ranks = report.stage2.selection.prospectRanks;
  console.log(
    `\nTarget Scope: ${q.businessScope} | Queries Used: ${JSON.stringify(q.queriesUsed)} (source=${q.source}, confidence=${q.confidence}, country=${q.country})`,
  );
  console.log(
    `SERP Status: Google=${report.stage2.googleSerp.status} | Bing=${report.stage2.bingSerp.status}`,
  );
  console.log(
    `Prospect Ranks: Google=${ranks.googleRank ? `#${ranks.googleRank}` : "Not in Top 20"} | Bing=${ranks.bingRank ? `#${ranks.bingRank}` : "Not in Top 20"} | LocalPack=${ranks.googleLocalPackMentioned}`,
  );

  printCompetitorMatrix(report.stage3.matrix);

  const diff = report.stage3.pageGapDiff;
  console.log(`\nMissing Money Pages (Page-Gap Diff: ${diff.status}):`);
  if (diff.status !== "ok") {
    console.log(`  (${diff.reason ?? "Unavailable"})`);
  } else if (diff.gaps.length === 0) {
    console.log("  No high-confidence missing commercial pages detected.");
  } else {
    for (const g of diff.gaps.slice(0, 8)) {
      const examples = g.competitorExamples.map((e) => `${e.domain}${e.path}`).join(", ");
      console.log(
        `  [${g.priority.toUpperCase()}] ${g.topicLabel} (${g.category}, ${g.foundInCompetitorCount} comp${g.appearsInCompetitorNav ? ", in nav" : ""}) -> ${examples}`,
      );
    }
  }

  if (report.stage4) {
    const s4 = report.stage4;
    console.log(`\nStage 4 Synthesis (${s4.narrative.source}${s4.narrative.modelUsed ? ` / ${s4.narrative.modelUsed}` : ""}):`);
    console.log(`  Headline: ${s4.narrative.headline}`);
    console.log(`  Verdict:  ${s4.narrative.executiveVerdict}`);
    for (const fix of s4.narrative.priorityFixes) {
      console.log(`  - [${fix.priority}] ${fix.title} -> ${fix.verifiedEvidence}`);
    }
    if (s4.warnings.length > 0) {
      console.log(`  Warnings: ${s4.warnings.join(" | ")}`);
    }
    if (s4.pdfArtifacts?.brief) {
      const b = s4.pdfArtifacts.brief;
      console.log(
        `\nExecutive Brief (${b.pageCount} pages, ${b.fileSizeBytes ? `${(b.fileSizeBytes / 1024).toFixed(1)} KB` : "? KB"}, ${b.overflowWarnings.length} overflow): ${b.pdfPath}`,
      );
    }
    if (s4.pdfArtifacts?.dossier) {
      const d = s4.pdfArtifacts.dossier;
      console.log(
        `Full Dossier (${d.pageCount} pages, ${d.fileSizeBytes ? `${(d.fileSizeBytes / 1024).toFixed(1)} KB` : "? KB"}, ${d.overflowWarnings.length} overflow): ${d.pdfPath}`,
      );
    }
    if (s4.pdf && !s4.pdfArtifacts) {
      console.log(`\nPDF Report (${s4.pdf.pageCount} pages): ${s4.pdf.pdfPath}`);
      console.log(`HTML Preview: ${s4.pdf.htmlPath}`);
    }
  }

  if (report.v3HealthScore || report.decisionEngine) {
    console.log("\nV3.0 Deep Intelligence Summary:");
    if (report.v3HealthScore) {
      console.log(
        `  6-Pillar Score: ${report.v3HealthScore.overallScore}/100 (${report.v3HealthScore.confidence}, ${report.v3HealthScore.availableWeightPercent}% weight)`,
      );
    }
    if (report.decisionEngine) {
      console.log(`  Archetype: ${report.decisionEngine.archetype.label}`);
      for (const opp of report.decisionEngine.opportunities.slice(0, 4)) {
        console.log(
          `    - [${opp.quadrant}/${opp.roadmapPhase}] ${opp.title} (Impact ${opp.impactScore}, Effort ${opp.effortScore})`,
        );
      }
    }
    const ux = report.stage1.modules.uxCroBrand?.data;
    if (ux) {
      console.log(
        `  Brand: ${ux.brandProfile.businessName} | Colors: ${ux.brandProfile.brandColors.join(", ") || "none"} | Axe Violations: ${ux.accessibility.totalViolations}`,
      );
    }
    const vis = report.stage1.modules.visualCapture?.data;
    if (vis) {
      console.log(
        `  Visuals: ${vis.assetsDir} (${vis.annotations.length} pins, ${vis.crops.length} crops)`,
      );
    }
    const crawl = report.stage1.modules.multiPageCrawl?.data;
    if (crawl) {
      console.log(
        `  Multi-Page Crawl: ${crawl.summary.pagesAudited} pages, ${crawl.summary.brokenPagesCount} broken, ${crawl.summary.thinContentPages.length} thin, ${crawl.summary.totalImgsMissingAlt} missing alts`,
      );
    }
  }

  console.log(`\nSaved JSON report: ${outPath}\n`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.fromJson) {
    const jsonPath = path.resolve(process.cwd(), args.fromJson);
    const raw = await fs.readFile(jsonPath, "utf-8");
    const existing = JSON.parse(raw) as FullAuditReport;
    const startedAtMs = Date.now();
    const stage4 = await runStage4SynthesisAndPdf(existing, {
      noPdf: args.noPdf,
      pdfMode: args.pdfMode,
      noAi: args.noAi,
      pdfOut: args.pdfOut,
    });
    const updated: FullAuditReport = {
      ...existing,
      schemaVersion: "3.0.0",
      totalDurationMs: Date.now() - startedAtMs,
      stage4,
    };
    const outPath = args.out ? path.resolve(process.cwd(), args.out) : jsonPath;
    await fs.writeFile(outPath, JSON.stringify(updated, null, 2), "utf-8");
    printFullSummary(updated, outPath);
    return;
  }

  if (!args.url) {
    console.error(
      'Usage: npm run audit -- --url="https://example.com" [--keyword="..."] [--city="..."] [--country="za"] [--competitors="a.co.za,b.co.za"] [--full-competitor-psi] [--stage1-only] [--no-cache] [--no-pdf] [--no-ai] [--pdf-out="./output/custom.pdf"] [--from-json="./output/site-full.json"] [--out="./output/custom.json"]',
    );
    process.exit(1);
  }

  if (args.stage1Only) {
    const report = await runStage1Recon(args.url, {
      bypassCache: args.noCache,
      skipVisuals: args.skipVisuals,
    });
    const defaultOut = path.resolve(
      process.cwd(),
      "output",
      `${report.target.registrableDomain}-stage1.json`,
    );
    const outPath = args.out ? path.resolve(process.cwd(), args.out) : defaultOut;
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, JSON.stringify(report, null, 2), "utf-8");
    console.log(`\nMagnify Stage 1 Recon — ${report.target.registrableDomain}`);
    printStage1Block(report);
    console.log(`\nSaved JSON report: ${outPath}\n`);
    return;
  }

  const report = await runFullAudit(args.url, {
    keyword: args.keyword,
    city: args.city,
    country: args.country,
    businessScope: args.scope,
    competitors: args.competitors,
    fullCompetitorPsi: args.fullCompetitorPsi,
    bypassCache: args.noCache,
    skipVisuals: args.skipVisuals,
    leanSerpMode: args.leanSerp,
    noPdf: args.noPdf,
    pdfMode: args.pdfMode,
    noAi: args.noAi,
    pdfOut: args.pdfOut,
  });

  const defaultOut = path.resolve(
    process.cwd(),
    "output",
    `${report.stage1.target.registrableDomain}-full.json`,
  );
  const outPath = args.out ? path.resolve(process.cwd(), args.out) : defaultOut;
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(report, null, 2), "utf-8");

  printFullSummary(report, outPath);
}

main().catch((err) => {
  console.error("Fatal CLI error:", err);
  process.exit(1);
});

import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { createCloudflareStoragePorts } from "../../adapters/cloudflare/d1-repositories.js";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type { AuditArtifactRecord, StoragePorts } from "../../core/ports/repositories.js";
import { classifyEmailType } from "../../modules/contact-parser.js";
import { parseEvidenceSummary } from "../../outreach/crm-outreach-state.js";
import {
  BatchAuditSchema,
  normalizeAssetStemToKind,
  ParseCsvSchema,
  RerunAuditSchema,
  ResynthesizeSchema,
  RunAuditSchema,
  SAFE_ASSET_FILENAME_RE,
  sanitizeContentDispositionFilename,
  SwapCompetitorSchema,
  UpdateDualNarrativeSchema,
  UpdateWorkflowSchema,
} from "../../shared/api-schemas.js";
import { compileDualReportCore } from "../../synthesis/dual-narrative-core.js";
import { applyDualTextGuardAndAntiHallucination } from "../../synthesis/text-guard.js";
import type { ClientDualNarrative, VerifiedEvidenceBundle } from "../../synthesis/types.js";
import { parseLeadsCsv } from "../../utils/csv.js";
import { normalizeTargetUrl } from "../../utils/url.js";
import { buildSynthesizedReportFromD1 } from "../d1-report-fallback.js";
import {
  BLOCKLIST_KEY,
  dispatchRemoteAuditJob,
  normalizeRegistrable,
  projectJobForSpa,
  readR2Json,
  resolveWorkerAudit,
  writeR2Json,
} from "../helpers.js";
import type { WorkerEnv } from "../types.js";

const MAX_DISPATCHES_PER_BATCH_REQUEST = 15;

export function createWorkerAuditRoutes() {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.get("/api/audits", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const [leads, latestAudits] = await Promise.all([
      ports.leads.listByOperator(op.id),
      ports.audits.listLatestByOperator(op.id),
    ]);
    const leadById = new Map(leads.map((l) => [l.id, l]));
    const artifactsByAuditId = await ports.audits.listArtifactsByAuditIds(
      latestAudits.map((a) => a.id),
    );

    const audits = latestAudits.map((audit) => {
      const lead = leadById.get(audit.leadId);
      const artifacts = artifactsByAuditId[audit.id] ?? [];
      const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
      const workflow = summary["workflow"] as { status?: string; note?: string } | undefined;
      const domain = lead?.registrableDomain ?? audit.publicSlug ?? audit.id;
      const briefArt = artifacts.find((a) => a.kind === "brief_pdf");
      const hasBriefPdf = Boolean(briefArt);
      const hasDossierPdf = artifacts.some((a) => a.kind === "dossier_pdf");
      const hasAssets = artifacts.some(
        (a) =>
          a.kind.includes("hero") || a.kind.includes("annotated") || a.kind.includes("competitor"),
      );
      const score = audit.v3HealthScore ?? audit.v2HealthScore ?? 0;

      return {
        id: audit.publicSlug ?? domain,
        auditId: audit.id,
        domain,
        auditedAt: audit.completedAt || audit.createdAt,
        targetQuery: lead?.targetKeyword ?? domain,
        country: lead?.country ?? "za",
        healthScore: audit.v2HealthScore ?? score,
        confidence: audit.confidence ?? "medium",
        hasPdf: hasBriefPdf,
        hasHtml: artifacts.some((a) => a.kind === "brief_html"),
        pageCount: briefArt?.pageCount ?? (hasBriefPdf ? 2 : null),
        overflowCount: briefArt?.overflowCount ?? 0,
        warningsCount: 0,
        competitorCount: Array.isArray(summary["competitorMatrix"])
          ? Math.max(0, (summary["competitorMatrix"] as unknown[]).length - 1)
          : audit.topCompetitorDomain
            ? 1
            : 0,
        clientDisplayName: lead?.companyName ?? domain,
        v3Score: score,
        archetypeLabel: (summary["archetypeLabel"] as string | null) ?? audit.archetypeId,
        hasBriefPdf,
        hasDossierPdf,
        hasAssets,
        workflowStatus: (workflow?.status ?? "new") as
          | "new"
          | "reviewed"
          | "brief_sent"
          | "dossier_sent"
          | "replied",
        workflowNote: workflow?.note ?? "",
      };
    });

    audits.sort((a, b) => Date.parse(b.auditedAt) - Date.parse(a.auditedAt));
    return c.json({ audits });
  });

  app.post("/api/audits/run", zValidator("json", RunAuditSchema), async (c) => {
    const input = c.req.valid("json");
    const target = normalizeTargetUrl(input.url);
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: target.registrableDomain,
      normalizedUrl: target.normalizedUrl,
      companyName: input.companyName ?? null,
      targetKeyword: input.keyword ?? null,
      city: input.city ?? null,
      country: input.country || "za",
      businessScope: input.businessScope ?? "auto",
      sourceType: "manual",
    });
    if (input.contactEmail?.trim()) {
      const manualEmail = input.contactEmail.trim().toLowerCase();
      const existing = await ports.leads.listContacts(lead.id);
      if (!existing.some((ct) => ct.email.toLowerCase() === manualEmail)) {
        const fullName = input.contactName?.trim() || null;
        await ports.leads.addContact({
          leadId: lead.id,
          fullName,
          firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
          roleTitle: null,
          email: manualEmail,
          emailType: classifyEmailType(manualEmail),
          verificationStatus: "syntax_mx_ok",
          verificationProvider: "manual_intake",
          sourceUrl: target.normalizedUrl,
          isPrimary: existing.length === 0,
        });
      }
    }
    await transitionLeadState(ports, {
      leadId: lead.id,
      toState: "queued_for_audit",
    });

    const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
      leadId: lead.id,
      jobType: "full_deep_audit",
      payload: {
        url: target.normalizedUrl,
        keyword: input.keyword,
        city: input.city,
        country: input.country || "za",
        businessScope: input.businessScope ?? "auto",
        leanSerpMode: Boolean(input.leanSerpMode),
        skipVisuals: Boolean(input.skipVisuals),
      },
    });
    return c.json({ jobId: job.id, job: projectJobForSpa(job), leadId: lead.id }, 202);
  });

  app.post("/api/audits/parse-csv", zValidator("json", ParseCsvSchema), (c) => {
    const { csvText, defaultCountry } = c.req.valid("json");
    const parsed = parseLeadsCsv(csvText, { defaultCountry, maxRows: 50 });
    const leads = parsed.rows.map((r) => ({
      url: r.normalizedUrl,
      ...(r.companyName ? { companyName: r.companyName } : {}),
      ...(r.contactName ? { contactName: r.contactName } : {}),
      ...(r.contactEmail ? { contactEmail: r.contactEmail } : {}),
      ...(r.keyword ? { keyword: r.keyword } : {}),
      ...(r.city ? { city: r.city } : {}),
      country: r.country,
      businessScope: r.businessScope,
    }));
    return c.json({ leads, truncated: parsed.truncated, invalidRows: parsed.invalidRows });
  });

  app.post("/api/audits/batch", zValidator("json", BatchAuditSchema), async (c) => {
    const { leads: batchInputs } = c.req.valid("json");

    // Intra-batch deduplication by normalized registrableDomain
    const seenDomains = new Set<string>();
    const uniqueItems: Array<{ item: (typeof batchInputs)[number]; target: ReturnType<typeof normalizeTargetUrl> }> = [];
    let skippedDuplicates = 0;

    for (const item of batchInputs) {
      const target = normalizeTargetUrl(item.url);
      if (seenDomains.has(target.registrableDomain)) {
        skippedDuplicates += 1;
        continue;
      }
      seenDomains.add(target.registrableDomain);
      uniqueItems.push({ item, target });
    }

    if (uniqueItems.length > MAX_DISPATCHES_PER_BATCH_REQUEST) {
      return c.json(
        {
          error: `Cloudflare Free tier supports up to ${MAX_DISPATCHES_PER_BATCH_REQUEST} unique audits per batch request (received ${uniqueItems.length}). Split larger batches or use CSV import.`,
        },
        400,
      );
    }

    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const batchId = `batch-${Date.now().toString(36)}`;
    const jobs = [];
    const errors: Array<{ domain: string; error: string }> = [];

    for (const { item, target } of uniqueItems) {
      try {
        const lead = await ports.leads.upsertByDomain(op.id, {
          registrableDomain: target.registrableDomain,
          normalizedUrl: target.normalizedUrl,
          companyName: item.companyName ?? null,
          targetKeyword: item.keyword ?? null,
          city: item.city ?? null,
          country: item.country || "za",
          businessScope: item.businessScope ?? "auto",
          sourceType: "csv_import",
        });
        if (item.contactEmail?.trim()) {
          const manualEmail = item.contactEmail.trim().toLowerCase();
          const existing = await ports.leads.listContacts(lead.id);
          if (!existing.some((ct) => ct.email.toLowerCase() === manualEmail)) {
            const fullName = item.contactName?.trim() || null;
            await ports.leads.addContact({
              leadId: lead.id,
              fullName,
              firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
              roleTitle: null,
              email: manualEmail,
              emailType: classifyEmailType(manualEmail),
              verificationStatus: "syntax_mx_ok",
              verificationProvider: "csv_import",
              sourceUrl: target.normalizedUrl,
              isPrimary: existing.length === 0,
            });
          }
        }
        await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "queued_for_audit",
        });
        const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
          leadId: lead.id,
          jobType: "full_deep_audit",
          payload: {
            url: target.normalizedUrl,
            keyword: item.keyword,
            city: item.city,
            country: item.country || "za",
            businessScope: item.businessScope ?? "auto",
            leanSerpMode: Boolean(item.leanSerpMode),
            skipVisuals: Boolean(item.skipVisuals),
            batchId,
          },
        });
        jobs.push(projectJobForSpa(job));
      } catch (err) {
        errors.push({
          domain: target.registrableDomain,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return c.json(
      {
        batchId,
        skippedDuplicates,
        jobIds: jobs.map((j) => j.jobId),
        jobs,
        ...(errors.length > 0 ? { errors } : {}),
      },
      202,
    );
  });

  app.get("/api/batch/state", (c) => c.json({ state: null }));

  async function loadFullJsonFromR2(
    ports: StoragePorts,
    audit: { id: string; reportR2Key: string | null },
    artifacts: AuditArtifactRecord[],
  ): Promise<{ key: string; data: Record<string, unknown> } | null> {
    const jsonArt = artifacts.find((a) => a.kind === "full_json");
    const candidateKeys = Array.from(
      new Set(
        [jsonArt?.r2Key, audit.reportR2Key, `audits/${audit.id}/full_json.json`].filter(
          (k): k is string => Boolean(k),
        ),
      ),
    );
    for (const key of candidateKeys) {
      const obj = await ports.artifacts.get(key);
      if (obj) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(obj.data)) as Record<string, unknown>;
          return { key, data: parsed };
        } catch {
          // Try next candidate
        }
      }
    }
    return null;
  }

  app.get("/api/audits/:id", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const [artifacts, customBlocklist] = await Promise.all([
      ports.audits.listArtifacts(audit.id),
      readR2Json<string[]>(ports, BLOCKLIST_KEY, []),
    ]);

    const loaded = await loadFullJsonFromR2(ports, audit, artifacts);
    const fullReport = loaded?.data ?? (lead ? buildSynthesizedReportFromD1(lead, audit, artifacts) : null);

    const publicId = audit.publicSlug ?? lead?.registrableDomain ?? audit.id;
    const enrichedReport = {
      ...(fullReport ?? {}),
      publicSlug: audit.publicSlug ?? publicId,
      micrositeEnabled: audit.micrositeEnabled,
    };

    return c.json({
      id: publicId,
      report: enrichedReport,
      customBlocklist,
      pdfUrl: `/api/audits/${encodeURIComponent(publicId)}/pdf`,
      jsonUrl: `/api/audits/${encodeURIComponent(publicId)}/json`,
      previewUrl: `/api/audits/${encodeURIComponent(publicId)}/preview`,
    });
  });

  app.patch("/api/audits/:id/workflow", zValidator("json", UpdateWorkflowSchema), async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const body = c.req.valid("json");
    const workflow = {
      status: body.status,
      note: body.note.trim(),
      updatedAt: new Date().toISOString(),
    };
    await ports.audits.patchEvidenceSummary(resolved.audit.id, { workflow });

    return c.json({ ok: true, workflow });
  });

  app.delete("/api/audits/:id", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    await ports.artifacts.deletePrefix(`audits/${resolved.audit.id}/`);
    if (resolved.lead) {
      await ports.leads.delete(resolved.lead.id);
    }
    return c.json({ deleted: true, id: c.req.param("id") });
  });

  app.post(
    "/api/audits/:id/rerun",
    zValidator("json", RerunAuditSchema.optional()),
    async (c) => {
      const ports = createCloudflareStoragePorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
      const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
      if (!resolved || !resolved.lead) return c.json({ error: "Audit not found" }, 404);

      const overrides = c.req.valid("json") ?? {};
      const lead = resolved.lead;
      await transitionLeadState(ports, {
        leadId: lead.id,
        toState: "queued_for_audit",
      });

      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: lead.id,
        jobType: "full_deep_audit",
        payload: {
          url: lead.normalizedUrl,
          keyword: overrides.keyword ?? lead.targetKeyword ?? undefined,
          city: overrides.city ?? lead.city ?? undefined,
          country: overrides.country ?? lead.country ?? "za",
          businessScope: overrides.businessScope ?? lead.businessScope ?? "auto",
          noCache: overrides.noCache ?? false,
          noAi: overrides.noAi ?? false,
        },
      });
      return c.json({ ok: true, queued: true, jobId: job.id, job: projectJobForSpa(job) }, 202);
    },
  );

  app.patch(
    "/api/audits/:id/dual-narrative",
    zValidator("json", UpdateDualNarrativeSchema),
    async (c) => {
      const ports = createCloudflareStoragePorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
      const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
      if (!resolved) return c.json({ error: "Audit not found" }, 404);

      const { audit, lead } = resolved;
      const artifacts = await ports.audits.listArtifacts(audit.id);
      const loaded = await loadFullJsonFromR2(ports, audit, artifacts);
      if (!loaded) {
        return c.json({ error: "Full audit JSON not found in R2" }, 404);
      }

      const stage4 = (loaded.data["stage4"] ?? {}) as Record<string, unknown>;
      const existingDual = stage4["dualNarrative"] as ClientDualNarrative | undefined;
      if (!existingDual) {
        return c.json({ error: "Dual narrative not present on this audit" }, 400);
      }

      const patch = c.req.valid("json");
      const candidate: ClientDualNarrative = {
        ...existingDual,
        brief: { ...existingDual.brief, ...(patch.brief ?? {}) },
        dossier: { ...existingDual.dossier, ...(patch.dossier ?? {}) },
      };
      const guarded = applyDualTextGuardAndAntiHallucination(candidate, existingDual);

      loaded.data["stage4"] = {
        ...stage4,
        dualNarrative: guarded.narrative,
      };
      await writeR2Json(ports, loaded.key, loaded.data);

      await ports.audits.patchEvidenceSummary(audit.id, {
        headline: guarded.narrative.brief.coverHeadline,
        topThreeFixes: guarded.narrative.brief.topThreeFixes,
      });

      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: lead?.id ?? null,
        auditId: audit.id,
        jobType: "recompile_pdfs",
        payload: { url: lead?.normalizedUrl },
      });

      return c.json(
        {
          ok: true,
          queued: true,
          jobId: job.id,
          job: projectJobForSpa(job),
          dualNarrative: guarded.narrative,
          warnings: guarded.warnings,
        },
        202,
      );
    },
  );

  app.post(
    "/api/audits/:id/resynthesize",
    zValidator("json", ResynthesizeSchema.optional()),
    async (c) => {
      const ports = createCloudflareStoragePorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
      const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
      if (!resolved) return c.json({ error: "Audit not found" }, 404);

      const { audit, lead } = resolved;
      const artifacts = await ports.audits.listArtifacts(audit.id);
      const loaded = await loadFullJsonFromR2(ports, audit, artifacts);
      if (!loaded) {
        return c.json({ error: "Full audit JSON not found in R2" }, 404);
      }

      const stage4 = (loaded.data["stage4"] ?? {}) as Record<string, unknown>;
      const bundle = stage4["bundle"] as VerifiedEvidenceBundle | undefined;
      if (!bundle) {
        return c.json({ error: "VerifiedEvidenceBundle missing from R2 full_json" }, 400);
      }

      const body = c.req.valid("json") ?? {};
      const monthKey = new Date().toISOString().slice(0, 7);
      const { narrative, warnings } = await compileDualReportCore(bundle, {
        noAi: body.noAi,
        apiKey: c.env.GEMINI_API_KEY,
        model: c.env.GEMINI_MODEL,
        onUsage: async (units) => {
          await ports.quotas.increment(op.id, monthKey, "geminiCalls", units);
        },
      });

      loaded.data["stage4"] = {
        ...stage4,
        dualNarrative: narrative,
      };
      await writeR2Json(ports, loaded.key, loaded.data);

      await ports.audits.patchEvidenceSummary(audit.id, {
        headline: narrative.brief.coverHeadline,
        topThreeFixes: narrative.brief.topThreeFixes,
      });

      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: lead?.id ?? null,
        auditId: audit.id,
        jobType: "recompile_pdfs",
        payload: { url: lead?.normalizedUrl },
      });

      return c.json(
        {
          ok: true,
          queued: true,
          jobId: job.id,
          job: projectJobForSpa(job),
          dualNarrative: narrative,
          warnings,
        },
        202,
      );
    },
  );

  app.post(
    "/api/audits/:id/swap-competitor",
    zValidator("json", SwapCompetitorSchema),
    async (c) => {
      const ports = createCloudflareStoragePorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
      const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
      if (!resolved) return c.json({ error: "Audit not found" }, 404);

      const body = c.req.valid("json");
      if (body.blockReplacedDomain) {
        const norm = normalizeRegistrable(body.replaceDomain);
        if (norm) {
          const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
          current.add(norm);
          await writeR2Json(ports, BLOCKLIST_KEY, Array.from(current).sort());
        }
      }

      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: resolved.lead?.id ?? null,
        auditId: resolved.audit.id,
        jobType: "competitor_swap",
        payload: {
          url: resolved.lead?.normalizedUrl,
          replaceDomain: body.replaceDomain,
          withDomain: body.withDomain,
          blockReplacedDomain: Boolean(body.blockReplacedDomain),
          rerunAi: body.rerunAi ?? true,
        },
      });
      return c.json({ ok: true, queued: true, jobId: job.id, job: projectJobForSpa(job) }, 202);
    },
  );

  app.post("/api/audits/:id/recompile-pdfs", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
      leadId: resolved.lead?.id ?? null,
      auditId: resolved.audit.id,
      jobType: "recompile_pdfs",
      payload: {
        url: resolved.lead?.normalizedUrl,
      },
    });
    return c.json({ ok: true, queued: true, jobId: job.id, job: projectJobForSpa(job) }, 202);
  });

  async function serveAuditArtifact(
    c: Context<{ Bindings: WorkerEnv }>,
    kind: AuditArtifactRecord["kind"],
    fallbackKinds: AuditArtifactRecord["kind"][] = [],
  ) {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id") ?? "");
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const artifacts = await ports.audits.listArtifacts(audit.id);
    const kindsToTry = [kind, ...fallbackKinds];
    const domain = lead?.registrableDomain ?? audit.publicSlug ?? audit.id;

    const candidateKeys: string[] = [];
    for (const k of kindsToTry) {
      const matched = artifacts.find((a) => a.kind === k);
      if (matched?.r2Key) candidateKeys.push(matched.r2Key);
      const ext = k.endsWith("_pdf") ? "pdf" : k.endsWith("_html") ? "html" : k === "full_json" ? "json" : "jpg";
      candidateKeys.push(`audits/${audit.id}/${k}.${ext}`);
      if (k === "brief_pdf") candidateKeys.push(`${domain}-executive-brief.pdf`);
      if (k === "dossier_pdf") candidateKeys.push(`${domain}-full-dossier.pdf`);
      if (k === "full_json" && audit.reportR2Key) candidateKeys.push(audit.reportR2Key);
    }

    const dedupedKeys = Array.from(new Set(candidateKeys));
    const inline = c.req.query("inline") === "1";
    const suffix = kind === "dossier_pdf" ? "full-dossier" : "executive-brief";
    const safeJsonName = sanitizeContentDispositionFilename(`${domain}-magnify-audit.json`);
    const safePdfName = sanitizeContentDispositionFilename(`${domain}-magnify-${suffix}.pdf`);

    if (!kind.endsWith("_html") && ports.artifacts.getStream) {
      for (const key of dedupedKeys) {
        const streamObj = await ports.artifacts.getStream(key);
        if (streamObj) {
          if (kind === "full_json") {
            return new Response(streamObj.body, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Disposition": `attachment; filename="${safeJsonName}"`,
                "Cache-Control": "no-store",
              },
            });
          }
          return new Response(streamObj.body, {
            status: 200,
            headers: {
              "Content-Type": "application/pdf",
              "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safePdfName}"`,
              "Cache-Control": "no-store",
            },
          });
        }
      }
    }

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    for (const key of dedupedKeys) {
      obj = await ports.artifacts.get(key);
      if (obj) break;
    }
    if (!obj) return c.json({ error: `${kind} not found for this audit` }, 404);

    if (kind.endsWith("_html")) {
      return c.html(new TextDecoder().decode(obj.data), 200, { "Cache-Control": "no-store" });
    }
    if (kind === "full_json") {
      return c.body(new Uint8Array(obj.data), 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeJsonName}"`,
        "Cache-Control": "no-store",
      });
    }
    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${safePdfName}"`,
      "Cache-Control": "no-store",
    });
  }

  app.get("/api/audits/:id/brief/pdf", (c) => serveAuditArtifact(c, "brief_pdf"));
  app.get("/api/audits/:id/dossier/pdf", (c) => serveAuditArtifact(c, "dossier_pdf"));
  app.get("/api/audits/:id/pdf", (c) => serveAuditArtifact(c, "brief_pdf"));
  app.get("/api/audits/:id/brief/preview", (c) => serveAuditArtifact(c, "brief_html"));
  app.get("/api/audits/:id/dossier/preview", (c) => serveAuditArtifact(c, "dossier_html"));
  app.get("/api/audits/:id/preview", (c) => serveAuditArtifact(c, "brief_html", ["dossier_html"]));
  app.get("/api/audits/:id/json", (c) => serveAuditArtifact(c, "full_json"));

  app.get("/api/audits/:id/assets/:filename", async (c) => {
    const filename = c.req.param("filename");
    if (!SAFE_ASSET_FILENAME_RE.test(filename) || filename.includes("..")) {
      return c.json({ error: "Invalid asset filename" }, 400);
    }
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const artifacts = await ports.audits.listArtifacts(audit.id);
    const stemKind = normalizeAssetStemToKind(filename);
    const targetLower = filename.toLowerCase();
    const exactMatch = artifacts.find(
      (a) => a.r2Key.split(/[/\\]/).pop()?.toLowerCase() === targetLower,
    );
    const kindMatch = !exactMatch && stemKind ? artifacts.find((a) => a.kind === stemKind) : undefined;
    const underscoreVariant = filename.replace(/-/g, "_");
    const dashVariant = filename.replace(/_/g, "-");

    const candidateKeys = Array.from(
      new Set(
        [
          exactMatch?.r2Key,
          kindMatch?.r2Key,
          `audits/${audit.id}/${filename}`,
          `audits/${audit.id}/${underscoreVariant}`,
          lead ? `${lead.registrableDomain}-assets/${filename}` : null,
          lead ? `${lead.registrableDomain}-assets/${dashVariant}` : null,
        ].filter((k): k is string => Boolean(k)),
      ),
    );

    const lower = filename.toLowerCase();
    const defaultMime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";

    if (ports.artifacts.getStream) {
      for (const key of candidateKeys) {
        const streamObj = await ports.artifacts.getStream(key);
        if (streamObj) {
          return new Response(streamObj.body, {
            status: 200,
            headers: {
              "Content-Type": streamObj.contentType ?? defaultMime,
              "Cache-Control": "no-store",
            },
          });
        }
      }
    }

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    for (const key of candidateKeys) {
      obj = await ports.artifacts.get(key);
      if (obj) break;
    }
    if (!obj) return c.json({ error: "Asset not found" }, 404);

    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": obj.contentType ?? defaultMime,
      "Cache-Control": "no-store",
    });
  });

  app.get("/api/jobs/active", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const recent = await ports.jobs.listRecent(op.id, 30);
    const tenMinMs = 10 * 60 * 1000;
    const nowMs = Date.now();
    const active = recent
      .filter(
        (j) =>
          j.status === "queued" ||
          j.status === "dispatched" ||
          j.status === "running" ||
          nowMs - Date.parse(j.updatedAt) <= tenMinMs,
      )
      .map(projectJobForSpa);
    return c.json({ jobs: active });
  });

  app.get("/api/jobs/:jobId", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const job = await ports.jobs.getById(c.req.param("jobId"));
    if (!job || job.operatorId !== op.id) return c.json({ error: "Job not found" }, 404);
    return c.json({ job: projectJobForSpa(job) });
  });

  return app;
}

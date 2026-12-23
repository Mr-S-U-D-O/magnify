import { Hono } from "hono";
import {
  InvalidStateTransitionError,
  transitionLeadState,
} from "../../core/lifecycle/lead-state-machine.js";
import type { AuditArtifactRecord, StoragePorts } from "../../core/ports/repositories.js";
import { buildQuickWinFixPack } from "../../lead-magnet/fix-pack.js";
import {
  renderAuditMicrositeHtml,
  type MicrositeCompetitorRow,
  type MicrositeDossierBreakdown,
  type MicrositeFixItem,
  type MicrositeMissingPageItem,
  type MicrositePillarItem,
} from "../../lead-magnet/microsite-template.js";
import {
  buildFullAuditEvidenceSummary,
  type FullAuditReportLike,
} from "../../outreach/crm-sync-logic.js";
import { parseCookies, verifySessionCookieValue } from "../middleware/operator-auth.js";
import { sanitizeContentDispositionFilename } from "../../shared/api-schemas.js";

const ALLOWED_MICROSITE_EVENTS = new Set([
  "microsite_view",
  "microsite_scroll_75",
  "fix_snippet_copied",
  "pdf_downloaded",
  "cta_booking_clicked",
  "tally_submitted",
]);

const BOT_UA_RE =
  /\b(bot|crawler|spider|headless|lighthouse|pingdom|uptime|slurp|curl|wget|python-requests)\b/i;

const SAFE_ASSET_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

function isSafeAssetFilename(filename: string): boolean {
  if (!filename) return false;
  if (
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("\0")
  ) {
    return false;
  }
  return SAFE_ASSET_RE.test(filename);
}

function keyBasename(r2Key: string): string {
  const parts = r2Key.split(/[/\\]/);
  return parts[parts.length - 1] ?? r2Key;
}

function inferMimeType(filename: string, storedType?: string): string {
  if (storedType) return storedType;
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function normalizeAssetStemToKind(filename: string): AuditArtifactRecord["kind"] | null {
  const stem = filename.replace(/\.[^.]+$/, "").toLowerCase().replace(/-/g, "_");
  switch (stem) {
    case "desktop_hero":
    case "mobile_hero":
    case "desktop_annotated":
    case "mobile_annotated":
    case "competitor1_desktop":
    case "competitor1_mobile":
    case "crop":
      return stem;
    default:
      if (stem.startsWith("crop_")) return "crop";
      return null;
  }
}

interface ParsedEvidenceSummary {
  headline?: string;
  archetypeLabel?: string;
  topThreeFixes?: MicrositeFixItem[];
  phone?: string | null;
  socialLinks?: string[];
  commercialPaths?: string[];
  primaryOfferingSummary?: string | null;
  title?: string | null;
  currentTitle?: string | null;
  metaDescription?: string | null;
  currentMetaDescription?: string | null;
  dmarcStatus?: string | null;
  dmarcRecord?: string | null;
  existingDmarcRecord?: string | null;
  recommendedDmarcRecord?: string | null;
  v3ScoreBreakdown?:
    | MicrositePillarItem[]
    | { pillarScores?: Record<string, { key?: string; label: string; score: number | null }> }
    | null;
  competitorMatrix?: MicrositeCompetitorRow[] | null;
  missingMoneyPages?: MicrositeMissingPageItem[] | null;
  dossierBreakdown?: MicrositeDossierBreakdown | null;
  visualAnnotations?: Array<{
    pinNumber: number;
    severity?: string;
    label: string;
    detail?: string;
  }>;
}

function extractPillarList(raw: ParsedEvidenceSummary["v3ScoreBreakdown"]): MicrositePillarItem[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw.length > 0 ? raw : null;
  if (raw.pillarScores && typeof raw.pillarScores === "object") {
    const list = Object.values(raw.pillarScores).map((p) => ({
      key: p.key,
      label: p.label,
      score: p.score,
    }));
    return list.length > 0 ? list : null;
  }
  return null;
}

async function hashIpDaily(ip: string, secretSalt: string): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${ip}:${day}:${secretSalt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 24);
}

export function createMicrositeRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getIpSalt: (env: unknown) => string;
  getTallyFormUrl?: (env: unknown) => string | undefined;
  getSessionSecret?: (env: unknown) => string | undefined;
}) {
  const router = new Hono();

  async function isOperatorPreviewOrBot(c: {
    req: { query(k: string): string | undefined; header(k: string): string | undefined };
    env: unknown;
  }): Promise<boolean> {
    if (c.req.query("preview") === "1") return true;
    const ua = c.req.header("user-agent") ?? "";
    if (BOT_UA_RE.test(ua)) return true;
    const secret = options.getSessionSecret?.(c.env) ?? options.getIpSalt(c.env);
    if (secret) {
      const cookies = parseCookies(c.req.header("cookie"));
      const session = await verifySessionCookieValue(cookies["mag_session"], secret);
      if (session) return true;
    }
    return false;
  }

  router.get("/:slug", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled || audit.status !== "completed") {
      return c.text("Not found", 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    if (!lead) return c.text("Not found", 404);
    const op = await ports.operators.getById(lead.operatorId);
    const artifacts = await ports.audits.listArtifacts(audit.id);

    let summary: ParsedEvidenceSummary = {};
    if (audit.evidenceSummaryJson) {
      try {
        summary = JSON.parse(audit.evidenceSummaryJson) as ParsedEvidenceSummary;
      } catch {
        summary = {};
      }
    }

    if (!summary.dossierBreakdown) {
      const jsonKeys = Array.from(
        new Set(
          [
            audit.reportR2Key,
            `audits/${audit.id}/full_json.json`,
            `${lead.registrableDomain}-full.json`,
          ].filter((k): k is string => Boolean(k)),
        ),
      );
      for (const jk of jsonKeys) {
        const rawReportObj = await ports.artifacts.get(jk);
        if (rawReportObj) {
          try {
            const parsedReport = JSON.parse(
              new TextDecoder().decode(rawReportObj.data),
            ) as FullAuditReportLike;
            if (parsedReport?.stage1?.target) {
              const hydrated = buildFullAuditEvidenceSummary(
                parsedReport,
                summary as Record<string, unknown>,
              );
              summary = hydrated as ParsedEvidenceSummary;
              await ports.audits.update(audit.id, {
                evidenceSummaryJson: JSON.stringify(hydrated),
              });
            }
          } catch {
            // keep existing summary
          }
          break;
        }
      }
    }

    let origin = `https://${lead.registrableDomain}`;
    try {
      origin = new URL(lead.normalizedUrl).origin;
    } catch {
      // keep fallback origin
    }

    const fixPack = buildQuickWinFixPack({
      domain: lead.registrableDomain,
      origin,
      businessName: lead.companyName ?? lead.registrableDomain,
      city: lead.city,
      country: lead.country,
      phone: summary.phone,
      socialLinks: summary.socialLinks,
      commercialPaths: summary.commercialPaths,
      primaryOfferingSummary: summary.primaryOfferingSummary,
      currentTitle: summary.currentTitle ?? summary.title,
      currentMetaDescription: summary.currentMetaDescription ?? summary.metaDescription,
      dmarcStatus: summary.dmarcStatus,
      existingDmarcRecord: summary.existingDmarcRecord,
      recommendedDmarcRecord: summary.recommendedDmarcRecord,
    });

    let agencyLogoDataUri: string | null = null;
    if (op?.logoR2Key) {
      const logoObj = await ports.artifacts.get(op.logoR2Key).catch(() => null);
      if (logoObj && logoObj.data.byteLength > 0) {
        const mime = logoObj.contentType ?? inferMimeType(op.logoR2Key);
        let bin = "";
        const bytes = logoObj.data;
        for (let i = 0; i < bytes.length; i++) {
          bin += String.fromCharCode(bytes[i]!);
        }
        agencyLogoDataUri = `data:${mime};base64,${btoa(bin)}`;
      }
    }

    const isPreview = await isOperatorPreviewOrBot(c);

    const desktopHeroArt = artifacts.find((a) => a.kind === "desktop_hero");
    const desktopArt =
      artifacts.find((a) => a.kind === "desktop_annotated") ??
      desktopHeroArt;
    const mobileArt =
      artifacts.find((a) => a.kind === "mobile_annotated") ??
      artifacts.find((a) => a.kind === "mobile_hero");
    const compArt = artifacts.find((a) => a.kind === "competitor1_desktop");

    const desktopAsset = desktopArt ? keyBasename(desktopArt.r2Key) : null;
    const desktopHeroAsset = desktopHeroArt ? keyBasename(desktopHeroArt.r2Key) : desktopAsset;
    const mobileAsset = mobileArt ? keyBasename(mobileArt.r2Key) : null;
    const competitorAsset = compArt ? keyBasename(compArt.r2Key) : null;

    const html = renderAuditMicrositeHtml({
      slug,
      domain: lead.registrableDomain,
      companyName: lead.companyName ?? lead.registrableDomain,
      healthScore: audit.v3HealthScore ?? audit.v2HealthScore ?? 50,
      confidence: audit.confidence,
      country: lead.country,
      headline: summary.headline ?? `${lead.registrableDomain} Growth & Speed Audit`,
      archetypeLabel: summary.archetypeLabel ?? audit.archetypeId ?? "Growth Audit",
      topCompetitorDomain: audit.topCompetitorDomain,
      topThreeFixes: summary.topThreeFixes ?? [],
      fixPack,
      agencyName: op?.agencyName ?? "Magnify",
      agencyLogoDataUri,
      isPreview,
      accentColor: op?.accentColor,
      primaryDark: op?.primaryDark,
      tallyFormUrl: options.getTallyFormUrl?.(c.env),
      bookingLink: op?.bookingLink,
      hasPdfAvailable: artifacts.some((a) => a.kind === "dossier_pdf" || a.kind === "brief_pdf"),
      visualProof:
        desktopAsset || mobileAsset
          ? {
              desktopAsset,
              desktopHeroAsset,
              mobileAsset,
              competitorAsset,
              annotations: summary.visualAnnotations ?? [],
            }
          : null,
      pillarBreakdown: extractPillarList(summary.v3ScoreBreakdown),
      competitorMatrix: summary.competitorMatrix ?? null,
      missingMoneyPages: summary.missingMoneyPages ?? null,
      dossierBreakdown: summary.dossierBreakdown ?? null,
    });

    return c.html(html, 200, {
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy":
        "default-src 'self' 'unsafe-inline'; frame-src https://tally.so https://calendly.com; img-src 'self' data:;",
    });
  });

  router.get("/:slug/pdf", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled || audit.status !== "completed") {
      return c.text("Not found", 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    const artifacts = await ports.audits.listArtifacts(audit.id);
    const dossier = artifacts.find((a) => a.kind === "dossier_pdf");
    const briefFallback = artifacts.find((a) => a.kind === "brief_pdf");

    const dossierKeys = Array.from(
      new Set(
        [
          dossier?.r2Key,
          `audits/${audit.id}/dossier_pdf.pdf`,
          lead ? `${lead.registrableDomain}-full-dossier.pdf` : null,
        ].filter((k): k is string => Boolean(k)),
      ),
    );
    const briefKeys = Array.from(
      new Set(
        [
          briefFallback?.r2Key,
          `audits/${audit.id}/brief_pdf.pdf`,
          lead ? `${lead.registrableDomain}-executive-brief.pdf` : null,
        ].filter((k): k is string => Boolean(k)),
      ),
    );

    const allKeys: Array<{ key: string; isBrief: boolean }> = [
      ...dossierKeys.map((key) => ({ key, isBrief: false })),
      ...briefKeys.map((key) => ({ key, isBrief: true })),
    ];

    const recordDownloadEvent = async () => {
      if (!(await isOperatorPreviewOrBot(c))) {
        await ports.outreach.recordEvent({
          outreachEmailId: null,
          leadId: audit.leadId,
          auditId: audit.id,
          eventType: "pdf_downloaded",
          userAgent: c.req.header("user-agent") ?? null,
          ipHash: null,
          metadataJson: null,
        });
      }
    };

    const domainBase = lead?.registrableDomain ?? "audit";

    if (ports.artifacts.getStream) {
      for (const candidate of allKeys) {
        const streamObj = await ports.artifacts.getStream(candidate.key);
        if (streamObj) {
          await recordDownloadEvent();
          const filename = sanitizeContentDispositionFilename(
            `${domainBase}-${candidate.isBrief ? "executive-brief" : "full-dossier"}.pdf`,
          );
          return new Response(streamObj.body, {
            status: 200,
            headers: {
              "Content-Type": streamObj.contentType ?? "application/pdf",
              "Content-Disposition": `attachment; filename="${filename}"`,
              "X-Robots-Tag": "noindex, nofollow",
              "Cache-Control": "private, no-store",
            },
          });
        }
      }
    }

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    let isBriefFallback = false;
    for (const candidate of allKeys) {
      obj = await ports.artifacts.get(candidate.key);
      if (obj) {
        isBriefFallback = candidate.isBrief;
        break;
      }
    }

    if (!obj) {
      return c.text(
        dossier ? "PDF artifact missing" : "Full 8-Page Dossier PDF not available yet",
        404,
      );
    }

    await recordDownloadEvent();
    const filename = sanitizeContentDispositionFilename(
      `${domainBase}-${isBriefFallback ? "executive-brief" : "full-dossier"}.pdf`,
    );
    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": obj.contentType ?? "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "private, no-store",
    });
  });

  router.get("/:slug/assets/:filename", async (c) => {
    const slug = c.req.param("slug");
    const filename = c.req.param("filename");
    if (!isSafeAssetFilename(filename)) return c.text("Invalid asset", 400);

    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled || audit.status !== "completed") {
      return c.text("Not found", 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    const artifacts = await ports.audits.listArtifacts(audit.id);

    const targetLower = filename.toLowerCase();
    const stemKind = normalizeAssetStemToKind(filename);
    const exactMatch = artifacts.find(
      (a) => keyBasename(a.r2Key).toLowerCase() === targetLower,
    );
    const kindMatch = !exactMatch && stemKind
      ? artifacts.find((a) => a.kind === stemKind)
      : undefined;

    const dashVariant = filename.replace(/_/g, "-");
    const underscoreVariant = filename.replace(/-/g, "_");

    const candidateKeys = Array.from(
      new Set(
        [
          exactMatch?.r2Key,
          kindMatch?.r2Key,
          `audits/${audit.id}/${filename}`,
          `audits/${audit.id}/${underscoreVariant}`,
          lead ? `${lead.registrableDomain}-assets/${filename}` : null,
          lead ? `${lead.registrableDomain}-assets/${dashVariant}` : null,
          `${audit.id}-assets/${filename}`,
          `${audit.id}-assets/${dashVariant}`,
        ].filter((k): k is string => Boolean(k)),
      ),
    );

    if (ports.artifacts.getStream) {
      for (const key of candidateKeys) {
        const streamObj = await ports.artifacts.getStream(key);
        if (streamObj) {
          return new Response(streamObj.body, {
            status: 200,
            headers: {
              "Content-Type": inferMimeType(filename, streamObj.contentType),
              "X-Robots-Tag": "noindex, nofollow",
              "Cache-Control": "private, max-age=300",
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

    if (!obj) return c.text("Not found", 404);

    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": inferMimeType(filename, obj.contentType),
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "private, max-age=300",
    });
  });

  router.post("/:slug/event", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled || audit.status !== "completed") {
      return c.json({ error: "Not found" }, 404);
    }

    if (await isOperatorPreviewOrBot(c)) {
      return c.json({ ok: true, ignored: true });
    }

    const body = (await c.req.json().catch(() => null)) as {
      eventType?: unknown;
      detail?: unknown;
    } | null;

    const eventType = typeof body?.eventType === "string" ? body.eventType : "";
    if (!eventType || !ALLOWED_MICROSITE_EVENTS.has(eventType)) {
      return c.json({ error: "Unsupported microsite event type" }, 400);
    }

    const detailStr =
      typeof body?.detail === "string" ? body.detail.slice(0, 200) : undefined;
    const clientIp =
      c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown";
    const ipHash = await hashIpDaily(clientIp, options.getIpSalt(c.env));

    // email_events.event_type CHECK in 0001_init.sql does not include 'tally_submitted';
    // map tally_submitted to 'cta_booking_clicked' with metadata source='tally_submitted'.
    const persistedEventType =
      eventType === "tally_submitted"
        ? "cta_booking_clicked"
        : (eventType as
            | "microsite_view"
            | "microsite_scroll_75"
            | "fix_snippet_copied"
            | "pdf_downloaded"
            | "cta_booking_clicked");

    const metadata =
      eventType === "tally_submitted"
        ? JSON.stringify({ source: "tally_submitted", ...(detailStr ? { detail: detailStr } : {}) })
        : detailStr
          ? JSON.stringify({ detail: detailStr.slice(0, 80) })
          : null;

    await ports.outreach.recordEvent({
      outreachEmailId: null,
      leadId: audit.leadId,
      auditId: audit.id,
      eventType: persistedEventType,
      userAgent: c.req.header("user-agent")?.slice(0, 200) ?? null,
      ipHash,
      metadataJson: metadata,
    });

    if (eventType === "microsite_view") {
      await ports.audits.update(audit.id, {
        micrositeViewsCount: audit.micrositeViewsCount + 1,
        micrositeLastViewedAt: new Date().toISOString(),
      });
    }

    if (
      eventType === "cta_booking_clicked" ||
      eventType === "fix_snippet_copied" ||
      eventType === "tally_submitted"
    ) {
      const lead = await ports.leads.getById(audit.leadId);
      if (lead) {
        await ports.notifications.create({
          operatorId: lead.operatorId,
          kind: "high_intent",
          leadId: lead.id,
          outreachEmailId: null,
          message: `${lead.registrableDomain}: ${eventType}${detailStr ? ` (${detailStr})` : ""}`,
        });
      }
    }

    if (eventType === "tally_submitted") {
      try {
        await transitionLeadState(ports, {
          leadId: audit.leadId,
          toState: "tally_submitted",
          manualOperatorOverride: true,
        });
      } catch (err) {
        if (!(err instanceof InvalidStateTransitionError)) {
          console.warn(
            "[microsite] transitionLeadState tally_submitted failed:",
            err instanceof Error ? err.message : String(err),
          );
        }
      }
    }

    return c.json({ ok: true });
  });

  return router;
}

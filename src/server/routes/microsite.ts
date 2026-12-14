import { Hono } from "hono";
import type { StoragePorts } from "../../core/ports/repositories.js";
import { buildQuickWinFixPack } from "../../lead-magnet/fix-pack.js";
import {
  renderAuditMicrositeHtml,
  type MicrositeFixItem,
} from "../../lead-magnet/microsite-template.js";

const ALLOWED_MICROSITE_EVENTS = new Set([
  "microsite_view",
  "microsite_scroll_75",
  "fix_snippet_copied",
  "pdf_downloaded",
  "cta_booking_clicked",
]);

const SAFE_ASSET_RE = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$/;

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
}) {
  const router = new Hono();

  router.get("/:slug", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled) {
      return c.text("Not found", 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    if (!lead) return c.text("Not found", 404);
    const op = await ports.operators.getById(lead.operatorId);

    const summary = audit.evidenceSummaryJson
      ? (JSON.parse(audit.evidenceSummaryJson) as {
          headline?: string;
          archetypeLabel?: string;
          topThreeFixes?: MicrositeFixItem[];
          phone?: string;
          socialLinks?: string[];
          commercialPaths?: string[];
          primaryOfferingSummary?: string;
        })
      : {};

    const fixPack = buildQuickWinFixPack({
      domain: lead.registrableDomain,
      origin: new URL(lead.normalizedUrl).origin,
      businessName: lead.companyName ?? lead.registrableDomain,
      city: lead.city,
      phone: summary.phone,
      socialLinks: summary.socialLinks,
      commercialPaths: summary.commercialPaths,
      primaryOfferingSummary: summary.primaryOfferingSummary,
    });

    const html = renderAuditMicrositeHtml({
      slug,
      domain: lead.registrableDomain,
      companyName: lead.companyName ?? lead.registrableDomain,
      healthScore: audit.v3HealthScore ?? audit.v2HealthScore ?? 50,
      headline: summary.headline ?? `${lead.registrableDomain} Growth & Speed Audit`,
      archetypeLabel: summary.archetypeLabel ?? audit.archetypeId ?? "Growth Audit",
      topCompetitorDomain: audit.topCompetitorDomain,
      topThreeFixes: summary.topThreeFixes ?? [],
      fixPack,
      agencyName: op?.agencyName ?? "Magnify",
      accentColor: op?.accentColor,
      primaryDark: op?.primaryDark,
      tallyFormUrl: options.getTallyFormUrl?.(c.env),
      bookingLink: op?.bookingLink,
    });

    return c.html(html, 200, {
      "X-Robots-Tag": "noindex, nofollow",
      "Content-Security-Policy":
        "default-src 'self' 'unsafe-inline'; frame-src https://tally.so https://calendly.com; img-src 'self' data:;",
    });
  });

  router.get("/:slug/pdf", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled) return c.text("Not found", 404);

    const artifacts = await ports.audits.listArtifacts(audit.id);
    const brief = artifacts.find((a) => a.kind === "brief_pdf");
    if (!brief) return c.text("Executive Brief PDF not available yet", 404);

    const obj = await ports.artifacts.get(brief.r2Key);
    if (!obj) return c.text("PDF artifact missing", 404);

    await ports.outreach.recordEvent({
      outreachEmailId: null,
      leadId: audit.leadId,
      auditId: audit.id,
      eventType: "pdf_downloaded",
      userAgent: c.req.header("user-agent") ?? null,
      ipHash: null,
      metadataJson: null,
    });

    const lead = await ports.leads.getById(audit.leadId);
    const filename = `${lead?.registrableDomain ?? "audit"}-executive-brief.pdf`;
    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
    });
  });

  router.get("/:slug/assets/:filename", async (c) => {
    const slug = c.req.param("slug");
    const filename = c.req.param("filename");
    if (!SAFE_ASSET_RE.test(filename)) return c.text("Invalid asset", 400);

    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled) return c.text("Not found", 404);

    const key = `audits/${audit.id}/${filename}`;
    const obj = await ports.artifacts.get(key);
    if (!obj) return c.text("Not found", 404);

    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": obj.contentType ?? "image/jpeg",
      "Cache-Control": "private, max-age=300",
    });
  });

  router.post("/:slug/event", async (c) => {
    const slug = c.req.param("slug");
    const ports = options.getPorts(c.env);
    const audit = await ports.audits.getBySlug(slug);
    if (!audit || !audit.micrositeEnabled) return c.json({ error: "Not found" }, 404);

    const body = (await c.req.json().catch(() => null)) as {
      eventType?: string;
      detail?: string;
    } | null;

    if (!body?.eventType || !ALLOWED_MICROSITE_EVENTS.has(body.eventType)) {
      return c.json({ error: "Unsupported microsite event type" }, 400);
    }

    const clientIp = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown";
    const ipHash = await hashIpDaily(clientIp, options.getIpSalt(c.env));

    await ports.outreach.recordEvent({
      outreachEmailId: null,
      leadId: audit.leadId,
      auditId: audit.id,
      eventType: body.eventType as
        | "microsite_view"
        | "microsite_scroll_75"
        | "fix_snippet_copied"
        | "pdf_downloaded"
        | "cta_booking_clicked",
      userAgent: c.req.header("user-agent")?.slice(0, 200) ?? null,
      ipHash,
      metadataJson: body.detail ? JSON.stringify({ detail: body.detail.slice(0, 80) }) : null,
    });

    if (body.eventType === "microsite_view") {
      await ports.audits.update(audit.id, {
        micrositeViewsCount: audit.micrositeViewsCount + 1,
        micrositeLastViewedAt: new Date().toISOString(),
      });
    }

    if (body.eventType === "cta_booking_clicked" || body.eventType === "fix_snippet_copied") {
      const lead = await ports.leads.getById(audit.leadId);
      if (lead) {
        await ports.notifications.create({
          operatorId: lead.operatorId,
          kind: "high_intent",
          leadId: lead.id,
          outreachEmailId: null,
          message: `${lead.registrableDomain}: ${body.eventType}${body.detail ? ` (${body.detail})` : ""}`,
        });
      }
    }

    return c.json({ ok: true });
  });

  return router;
}

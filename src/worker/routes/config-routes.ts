import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { createCloudflareStoragePorts } from "../../adapters/cloudflare/d1-repositories.js";
import {
  AddBlocklistSchema,
  sanitizeSvgMarkup,
  UpdateBrandingSchema,
  UploadLogoSchema,
} from "../../shared/api-schemas.js";
import {
  base64ToBytes,
  BLOCKLIST_KEY,
  BRANDING_EXTRAS_KEY,
  bytesToBase64,
  DEFAULT_BRANDING_EXTRAS,
  normalizeRegistrable,
  readR2Json,
  writeR2Json,
  type BrandingExtras,
} from "../helpers.js";
import type { WorkerEnv } from "../types.js";

export function createWorkerConfigRoutes() {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.get("/api/system/status", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const monthKey = new Date().toISOString().slice(0, 7);
    const [quota, leadsCount, blocklist] = await Promise.all([
      ports.quotas.get(op.id, monthKey),
      ports.leads.countByOperator(op.id),
      readR2Json<string[]>(ports, BLOCKLIST_KEY, []),
    ]);
    const hasKey = (val: string | undefined) => Boolean(val?.trim());

    c.header("Cache-Control", "no-store");
    return c.json({
      brand: "Magnify",
      appVersion: "4.0.0",
      runtime: "cloudflare_worker",
      apis: {
        googlePageSpeed: {
          configured: hasKey(c.env.GOOGLE_PAGESPEED_API_KEY ?? c.env.PAGESPEED_API_KEY),
          label: "Google PageSpeed & CrUX",
        },
        openPageRank: {
          configured: hasKey(c.env.OPEN_PAGERANK_API_KEY),
          label: "Keywords Everywhere Open Page Rank v1",
        },
        brightData: {
          configured: hasKey(c.env.BRIGHTDATA_API_KEY) && hasKey(c.env.BRIGHTDATA_SERP_ZONE),
          label: "Bright Data SERP (Google & Bing)",
        },
        serper: {
          configured: hasKey(c.env.SERPER_API_KEY),
          label: "Serper.dev Google SERP Fallback",
        },
        gemini: {
          configured: hasKey(c.env.GEMINI_API_KEY),
          model: c.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
          label: "Google Gemini Narrative & Relevance",
        },
        gmailOAuth: {
          configured:
            hasKey(c.env.GOOGLE_OAUTH_CLIENT_ID) && hasKey(c.env.GOOGLE_OAUTH_CLIENT_SECRET),
          label: "Gmail OAuth2 (Drafts-Only)",
        },
        tally: {
          configured: hasKey(c.env.TALLY_QUALIFY_FORM_URL) || Boolean(op.bookingLink?.trim()),
          label: "Tally Lead Qualification + Calendly",
        },
        playwright: {
          configured:
            hasKey(c.env.GH_DISPATCH_PAT) &&
            hasKey(c.env.GH_REPO_OWNER) &&
            hasKey(c.env.GH_REPO_NAME),
          label: "Remote Runner (GitHub Actions / Local)",
        },
      },
      customBlocklistCount: blocklist.length,
      savedAuditsCount: leadsCount,
      usage: {
        month: quota.month,
        updatedAt: quota.updatedAt,
        brightDataSerp: quota.brightDataSerp,
        serperSerp: quota.serperSerp,
        openPageRankDomains: quota.openPageRankDomains,
        pageSpeedCalls: quota.pagespeedCalls,
        geminiCalls: quota.geminiCalls,
        auditsRunThisMonth: quota.auditsRun,
      },
      usageCaps: {
        brightDataSerp: 5000,
        serperSerp: 2500,
        openPageRankDomains: 30000,
      },
    });
  });

  app.get("/api/branding", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    let logoDataUri: string | null = null;
    if (op.logoR2Key) {
      const obj = await ports.artifacts.get(op.logoR2Key);
      if (obj) {
        logoDataUri = `data:${obj.contentType ?? "image/png"};base64,${bytesToBase64(obj.data)}`;
      }
    }
    return c.json({
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        ...(op.logoR2Key ? { logoPath: op.logoR2Key } : {}),
        ...extras,
        agencyEmail: extras.agencyEmail ?? op.email,
      },
      hasLogo: Boolean(logoDataUri),
      logoDataUri,
    });
  });

  app.put("/api/branding", zValidator("json", UpdateBrandingSchema), async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const patch = c.req.valid("json");
    const updatedOp = await ports.operators.update(op.id, {
      ...(patch.agencyName !== undefined ? { agencyName: patch.agencyName } : {}),
      ...(patch.agencyTagline !== undefined ? { agencyTagline: patch.agencyTagline } : {}),
      ...(patch.agencyWebsite !== undefined ? { agencyWebsite: patch.agencyWebsite } : {}),
      ...(patch.agencyPhone !== undefined ? { agencyPhone: patch.agencyPhone } : {}),
      ...(patch.accentColor !== undefined ? { accentColor: patch.accentColor } : {}),
      ...(patch.primaryDark !== undefined ? { primaryDark: patch.primaryDark } : {}),
    });
    const prevExtras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    const nextExtras: BrandingExtras = {
      ...(patch.agencyEmail !== undefined
        ? { agencyEmail: patch.agencyEmail.trim() }
        : prevExtras.agencyEmail !== undefined
          ? { agencyEmail: prevExtras.agencyEmail }
          : {}),
      briefCtaHeading: patch.briefCtaHeading ?? prevExtras.briefCtaHeading,
      briefCtaBody: patch.briefCtaBody ?? prevExtras.briefCtaBody,
      dossierCtaHeading: patch.dossierCtaHeading ?? prevExtras.dossierCtaHeading,
      dossierCtaBody: patch.dossierCtaBody ?? prevExtras.dossierCtaBody,
    };
    await writeR2Json(ports, BRANDING_EXTRAS_KEY, nextExtras);

    let logoDataUri: string | null = null;
    if (updatedOp.logoR2Key) {
      const obj = await ports.artifacts.get(updatedOp.logoR2Key);
      if (obj) {
        logoDataUri = `data:${obj.contentType ?? "image/png"};base64,${bytesToBase64(obj.data)}`;
      }
    }
    return c.json({
      ok: true,
      branding: {
        agencyName: updatedOp.agencyName,
        agencyTagline: updatedOp.agencyTagline ?? "",
        agencyWebsite: updatedOp.agencyWebsite ?? "",
        agencyPhone: updatedOp.agencyPhone ?? "",
        accentColor: updatedOp.accentColor,
        primaryDark: updatedOp.primaryDark,
        ...(updatedOp.logoR2Key ? { logoPath: updatedOp.logoR2Key } : {}),
        ...nextExtras,
        agencyEmail: nextExtras.agencyEmail ?? updatedOp.email,
      },
      hasLogo: Boolean(logoDataUri),
      logoDataUri,
    });
  });

  app.post("/api/branding/logo", zValidator("json", UploadLogoSchema), async (c) => {
    const { dataUri } = c.req.valid("json");
    const match = dataUri.match(/^data:(image\/(?:png|jpeg|svg\+xml));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return c.json(
        { error: "Invalid logo dataUri. Allowed types: image/png, image/jpeg, image/svg+xml" },
        400,
      );
    }
    const mime = match[1]!;
    const b64 = match[2]!;
    let bytes = base64ToBytes(b64);
    if (bytes.byteLength === 0 || bytes.byteLength > 250 * 1024) {
      return c.json({ error: "Decoded logo must be between 1 byte and 250 KB" }, 400);
    }

    const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "svg";
    if (ext === "svg") {
      const cleanedSvg = sanitizeSvgMarkup(new TextDecoder().decode(bytes));
      bytes = new TextEncoder().encode(cleanedSvg);
    }

    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const r2Key = `branding/agency-logo.${ext}`;
    await ports.artifacts.deletePrefix("branding/agency-logo.");
    await ports.artifacts.put(r2Key, bytes, mime);
    await ports.operators.update(op.id, { logoR2Key: r2Key });
    const cleanDataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    return c.json({
      ok: true,
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        logoPath: r2Key,
        ...extras,
        agencyEmail: extras.agencyEmail ?? op.email,
      },
      logoDataUri: cleanDataUri,
    });
  });

  app.delete("/api/branding/logo", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    await ports.artifacts.deletePrefix("branding/agency-logo.");
    await ports.operators.update(op.id, { logoR2Key: null });
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    return c.json({
      ok: true,
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        ...extras,
        agencyEmail: extras.agencyEmail ?? op.email,
      },
      logoDataUri: null,
    });
  });

  app.get("/api/blocklist", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const domains = await readR2Json<string[]>(ports, BLOCKLIST_KEY, []);
    return c.json({ domains });
  });

  app.post("/api/blocklist", zValidator("json", AddBlocklistSchema), async (c) => {
    const { domain } = c.req.valid("json");
    const norm = normalizeRegistrable(domain);
    if (!norm) return c.json({ error: `Invalid domain: "${domain}"` }, 400);
    const ports = createCloudflareStoragePorts(c.env);
    const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
    current.add(norm);
    const domains = Array.from(current).sort();
    await writeR2Json(ports, BLOCKLIST_KEY, domains);
    return c.json({ ok: true, domains });
  });

  app.delete("/api/blocklist/:domain", async (c) => {
    const norm = normalizeRegistrable(c.req.param("domain"));
    const ports = createCloudflareStoragePorts(c.env);
    const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
    current.delete(norm);
    const domains = Array.from(current).sort();
    await writeR2Json(ports, BLOCKLIST_KEY, domains);
    return c.json({ ok: true, domains });
  });

  return app;
}

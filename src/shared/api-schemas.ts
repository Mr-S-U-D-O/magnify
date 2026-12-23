import { z } from "zod";
import type { AuditArtifactRecord } from "../core/ports/repositories.js";
import { ClientFixCardSchema } from "../synthesis/types.js";

export const BusinessScopeSchema = z.enum(["local", "national_ecommerce", "auto"]);

export const RunAuditSchema = z.object({
  url: z.string().min(1),
  companyName: z.string().optional(),
  contactName: z.string().optional(),
  contactEmail: z
    .string()
    .trim()
    .email("Invalid contactEmail")
    .optional()
    .or(z.literal("")),
  keyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().default("za"),
  businessScope: BusinessScopeSchema.optional(),
  manualCompetitors: z.array(z.string()).max(3).optional(),
  noCache: z.boolean().optional(),
  noAi: z.boolean().optional(),
  fullCompetitorPsi: z.boolean().optional(),
  skipVisuals: z.boolean().optional(),
  leanSerpMode: z.boolean().optional(),
});

export const BatchAuditSchema = z.object({
  leads: z.array(RunAuditSchema).min(1).max(50),
});

export const ParseCsvSchema = z.object({
  csvText: z.string().min(1),
  defaultCountry: z.string().default("za"),
});

export const SwapCompetitorSchema = z.object({
  replaceDomain: z.string().default(""),
  withDomain: z.string().min(1),
  blockReplacedDomain: z.boolean().optional(),
  rerunAi: z.boolean().optional(),
});

export const ResynthesizeSchema = z.object({
  noAi: z.boolean().optional(),
});

export const RerunAuditSchema = z.object({
  keyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  businessScope: BusinessScopeSchema.optional(),
  noCache: z.boolean().optional(),
  noAi: z.boolean().optional(),
});

const DOMAIN_HOST_RE =
  /^(?:https?:\/\/)?[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?:\/.*)?$/;

export const AddBlocklistSchema = z.object({
  domain: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(DOMAIN_HOST_RE, "Must be a valid domain name"),
});

export const UpdateWorkflowSchema = z.object({
  status: z.enum(["new", "reviewed", "brief_sent", "dossier_sent", "replied"]),
  note: z.string().max(400).default(""),
});

export const UpdateDualNarrativeSchema = z.object({
  brief: z
    .object({
      coverHeadline: z.string().min(1).optional(),
      brandSnapshot: z.string().min(1).optional(),
      executiveVerdict: z.string().min(1).optional(),
      competitorTakeaway: z.string().min(1).optional(),
      topThreeFixes: z.array(ClientFixCardSchema).length(3).optional(),
      dossierBridgeTeaser: z.string().min(1).optional(),
    })
    .optional(),
  dossier: z
    .object({
      executiveSummary: z.string().min(1).optional(),
      keyTakeaways: z.array(z.string().min(1)).length(3).optional(),
      uxTeardownNarrative: z.string().min(1).optional(),
      speedNarrative: z.string().min(1).optional(),
      onlineActivityNarrative: z.string().min(1).optional(),
      competitorShowdownNarrative: z.string().min(1).optional(),
      technicalAndAiNarrative: z.string().min(1).optional(),
      buyerDemandNarrative: z.string().min(1).optional(),
      roadmapIntro: z.string().min(1).optional(),
      roadmapFixes: z.array(ClientFixCardSchema).min(1).max(8).optional(),
    })
    .optional(),
});

export const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Must be a valid #RRGGBB hex color");

export const UpdateBrandingSchema = z.object({
  agencyName: z.string().min(1).max(80).optional(),
  agencyTagline: z.string().max(140).optional(),
  agencyWebsite: z.string().max(160).optional(),
  agencyEmail: z.string().max(120).optional(),
  agencyPhone: z.string().max(60).optional(),
  accentColor: HexColorSchema.optional(),
  primaryDark: HexColorSchema.optional(),
  briefCtaHeading: z.string().min(1).max(120).optional(),
  briefCtaBody: z.string().min(1).max(400).optional(),
  dossierCtaHeading: z.string().min(1).max(120).optional(),
  dossierCtaBody: z.string().min(1).max(400).optional(),
});

export const UploadLogoSchema = z.object({
  filename: z.string().min(1).max(120),
  dataUri: z.string().min(1),
});

export const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

export function normalizeAssetStemToKind(filename: string): AuditArtifactRecord["kind"] | null {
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

/**
 * Strips dangerous script/event/foreignObject constructs from uploaded SVG logos.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "");
}

/**
 * Sanitizes filenames used in `Content-Disposition` headers against quotes, CRLF, and path chars.
 */
export function sanitizeContentDispositionFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? raw;
  const clean = base
    .replace(/[\r\n\x00-\x1f\x7f"\\;]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return clean || "download.bin";
}

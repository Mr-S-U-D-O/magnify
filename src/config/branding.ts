import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "../utils/cache.js";

export interface AgencyBrandingConfig {
  agencyName: string;
  agencyTagline: string;
  agencyWebsite: string;
  agencyEmail: string;
  agencyPhone: string;
  accentColor: string;
  primaryDark: string;
  logoPath?: string;
  briefCtaHeading: string;
  briefCtaBody: string;
  dossierCtaHeading: string;
  dossierCtaBody: string;
}

export const DEFAULT_BRANDING: AgencyBrandingConfig = {
  agencyName: "Magnify",
  agencyTagline: "Digital Growth & Search Visibility Intelligence",
  agencyWebsite: "",
  agencyEmail: "",
  agencyPhone: "",
  accentColor: "#FE8C08",
  primaryDark: "#03192A",
  briefCtaHeading: "Full 8-page breakdown available on request",
  briefCtaBody:
    "We also compiled an 8-page breakdown covering your page-by-page site crawl, full interface teardown, what local buyers search on Google, and a 90-day fix sequence. Reply if you'd like it sent over.",
  dossierCtaHeading: "Next steps",
  dossierCtaBody:
    "Pass this sequence directly to whoever manages your website, or reply if you'd like a 15-minute walkthrough of the highest-impact items first.",
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function validateHexColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function getBrandingFilePath(customPath?: string): string {
  return customPath ?? path.resolve(process.cwd(), "data", "branding.json");
}

function cleanOptString(val: unknown): string | undefined {
  return typeof val === "string" ? val.trim() : undefined;
}

export async function loadBrandingConfig(customPath?: string): Promise<AgencyBrandingConfig> {
  const envBranding: Partial<AgencyBrandingConfig> = {
    agencyName: cleanOptString(process.env["AGENCY_NAME"]),
    agencyTagline: cleanOptString(process.env["AGENCY_TAGLINE"]),
    agencyWebsite: cleanOptString(process.env["AGENCY_WEBSITE"]),
    agencyEmail: cleanOptString(process.env["AGENCY_EMAIL"]),
    agencyPhone: cleanOptString(process.env["AGENCY_PHONE"]),
    accentColor: cleanOptString(process.env["AGENCY_ACCENT_COLOR"]),
    primaryDark: cleanOptString(process.env["AGENCY_PRIMARY_DARK"]),
    logoPath: cleanOptString(process.env["AGENCY_LOGO_PATH"]),
  };

  let fileBranding: Partial<AgencyBrandingConfig> = {};
  const filePath = getBrandingFilePath(customPath);
  try {
    if (fs.existsSync(filePath)) {
      const raw = await fsp.readFile(filePath, "utf-8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        fileBranding = {
          agencyName: cleanOptString(parsed["agencyName"]),
          agencyTagline: cleanOptString(parsed["agencyTagline"]),
          agencyWebsite: cleanOptString(parsed["agencyWebsite"]),
          agencyEmail: cleanOptString(parsed["agencyEmail"]),
          agencyPhone: cleanOptString(parsed["agencyPhone"]),
          accentColor: cleanOptString(parsed["accentColor"]),
          primaryDark: cleanOptString(parsed["primaryDark"]),
          logoPath: cleanOptString(parsed["logoPath"]),
          briefCtaHeading: cleanOptString(parsed["briefCtaHeading"]),
          briefCtaBody: cleanOptString(parsed["briefCtaBody"]),
          dossierCtaHeading: cleanOptString(parsed["dossierCtaHeading"]),
          dossierCtaBody: cleanOptString(parsed["dossierCtaBody"]),
        };
      }
    }
  } catch {
    // Ignore malformed branding.json and fall back to env/defaults
  }

  const pick = (fileVal: string | undefined, envVal: string | undefined, defVal: string): string =>
    (fileVal && fileVal.length > 0 ? fileVal : envVal && envVal.length > 0 ? envVal : defVal);

  const logoPath =
    fileBranding.logoPath || envBranding.logoPath || undefined;

  return {
    agencyName: pick(fileBranding.agencyName, envBranding.agencyName, DEFAULT_BRANDING.agencyName),
    agencyTagline: pick(
      fileBranding.agencyTagline,
      envBranding.agencyTagline,
      DEFAULT_BRANDING.agencyTagline,
    ),
    agencyWebsite: pick(
      fileBranding.agencyWebsite,
      envBranding.agencyWebsite,
      DEFAULT_BRANDING.agencyWebsite,
    ),
    agencyEmail: pick(fileBranding.agencyEmail, envBranding.agencyEmail, DEFAULT_BRANDING.agencyEmail),
    agencyPhone: pick(fileBranding.agencyPhone, envBranding.agencyPhone, DEFAULT_BRANDING.agencyPhone),
    accentColor: validateHexColor(
      fileBranding.accentColor ?? envBranding.accentColor,
      DEFAULT_BRANDING.accentColor,
    ),
    primaryDark: validateHexColor(
      fileBranding.primaryDark ?? envBranding.primaryDark,
      DEFAULT_BRANDING.primaryDark,
    ),
    ...(logoPath ? { logoPath } : {}),
    briefCtaHeading: pick(
      fileBranding.briefCtaHeading,
      undefined,
      DEFAULT_BRANDING.briefCtaHeading,
    ),
    briefCtaBody: pick(fileBranding.briefCtaBody, undefined, DEFAULT_BRANDING.briefCtaBody),
    dossierCtaHeading: pick(
      fileBranding.dossierCtaHeading,
      undefined,
      DEFAULT_BRANDING.dossierCtaHeading,
    ),
    dossierCtaBody: pick(fileBranding.dossierCtaBody, undefined, DEFAULT_BRANDING.dossierCtaBody),
  };
}

export async function saveBrandingConfig(
  input: Partial<AgencyBrandingConfig>,
  customPath?: string,
): Promise<AgencyBrandingConfig> {
  const current = await loadBrandingConfig(customPath);
  const merged: AgencyBrandingConfig = {
    agencyName: input.agencyName?.trim() || current.agencyName,
    agencyTagline:
      input.agencyTagline !== undefined ? input.agencyTagline.trim() : current.agencyTagline,
    agencyWebsite: input.agencyWebsite?.trim() ?? current.agencyWebsite,
    agencyEmail: input.agencyEmail?.trim() ?? current.agencyEmail,
    agencyPhone: input.agencyPhone?.trim() ?? current.agencyPhone,
    accentColor: validateHexColor(input.accentColor, current.accentColor),
    primaryDark: validateHexColor(input.primaryDark, current.primaryDark),
    ...(input.logoPath !== undefined
      ? input.logoPath.trim()
        ? { logoPath: input.logoPath.trim() }
        : {}
      : current.logoPath
        ? { logoPath: current.logoPath }
        : {}),
    briefCtaHeading: input.briefCtaHeading?.trim() || current.briefCtaHeading,
    briefCtaBody: input.briefCtaBody?.trim() || current.briefCtaBody,
    dossierCtaHeading: input.dossierCtaHeading?.trim() || current.dossierCtaHeading,
    dossierCtaBody: input.dossierCtaBody?.trim() || current.dossierCtaBody,
  };

  const filePath = getBrandingFilePath(customPath);
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomic(filePath, JSON.stringify(merged, null, 2));
  return merged;
}

const MAX_LOGO_BYTES = 250 * 1024;

export async function loadBrandingLogoDataUri(
  logoPath?: string,
  projectRoot?: string,
): Promise<string | null> {
  if (!logoPath || !logoPath.trim()) return null;
  const root = path.resolve(projectRoot ?? process.cwd());
  const resolved = path.resolve(root, logoPath.trim());
  const rootPrefix = root + path.sep;
  if (!resolved.startsWith(rootPrefix)) {
    return null;
  }

  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile() || stat.size > MAX_LOGO_BYTES || stat.size === 0) {
      return null;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : ext === ".webp"
            ? "image/webp"
            : ext === ".svg"
              ? "image/svg+xml"
              : null;
    if (!mime) return null;

    const buf = await fsp.readFile(resolved);
    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

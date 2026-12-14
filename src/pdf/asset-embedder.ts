import fsp from "node:fs/promises";
import path from "node:path";
import { assertSafeAuditId, getOutputDir } from "../server/store.js";

export interface EmbeddedVisualAssets {
  desktopHero: string | null;
  mobileHero: string | null;
  desktopAnnotated: string | null;
  mobileAnnotated: string | null;
  crop1: string | null;
  crop2: string | null;
  competitor1Desktop: string | null;
  competitor1Mobile: string | null;
}

const MAX_EMBED_BYTES = 500 * 1024;

async function readContainedJpegDataUri(
  assetsDir: string,
  filename: string,
): Promise<string | null> {
  const prefix = assetsDir + path.sep;
  const resolved = path.resolve(assetsDir, filename);
  if (!resolved.startsWith(prefix)) {
    return null;
  }

  try {
    const stat = await fsp.stat(resolved);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_EMBED_BYTES) {
      return null;
    }
    const buf = await fsp.readFile(resolved);
    return `data:image/jpeg;base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

export async function embedAuditVisualAssets(
  auditId: string,
  outputDir?: string,
): Promise<EmbeddedVisualAssets> {
  const safeId = assertSafeAuditId(auditId);
  const baseDir = path.resolve(getOutputDir(outputDir));
  const prefix = baseDir + path.sep;
  const assetsDir = path.resolve(baseDir, `${safeId}-assets`);
  if (!assetsDir.startsWith(prefix)) {
    throw new Error(`Invalid assets path for auditId "${auditId}"`);
  }

  const [
    desktopHero,
    mobileHero,
    desktopAnnotated,
    mobileAnnotated,
    crop1,
    crop2,
    competitor1Desktop,
  ] = await Promise.all([
    readContainedJpegDataUri(assetsDir, "desktop-hero.jpg"),
    readContainedJpegDataUri(assetsDir, "mobile-hero.jpg"),
    readContainedJpegDataUri(assetsDir, "desktop-annotated.jpg"),
    readContainedJpegDataUri(assetsDir, "mobile-annotated.jpg"),
    readContainedJpegDataUri(assetsDir, "crop-1.jpg"),
    readContainedJpegDataUri(assetsDir, "crop-2.jpg"),
    readContainedJpegDataUri(assetsDir, "competitor1-desktop.jpg"),
  ]);
  // Neither Brief nor Dossier embeds competitor1-mobile.jpg; skip reading it into memory.
  const competitor1Mobile: string | null = null;

  return {
    desktopHero,
    mobileHero,
    desktopAnnotated,
    mobileAnnotated,
    crop1,
    crop2,
    competitor1Desktop,
    competitor1Mobile,
  };
}

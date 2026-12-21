import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PROMPTS, getDefaultPrompt, interpolatePrompt } from "./default-prompts.js";

export { DEFAULT_PROMPTS, getDefaultPrompt, interpolatePrompt };

const PROMPTS_DIR = path.resolve(process.cwd(), "prompts");

/**
 * Strips the leading `/* ... *\/` documentation header from a prompt file.
 */
export function stripPromptHeader(raw: string): string {
  return raw.replace(/^\/\*[\s\S]*?\*\/\s*/m, "").trim();
}

/**
 * Loads a prompt file from `./prompts/<filename>` at runtime so operators can
 * edit AI personas and instructions without rebuilding TypeScript.
 * Returns `null` if the file does not exist (caller uses `DEFAULT_PROMPTS` fallback).
 */
export function loadPromptFile(filename: string, customDir?: string): string | null {
  const dir = customDir ?? PROMPTS_DIR;
  const fullPath = path.join(dir, path.basename(filename));
  try {
    if (!fs.existsSync(fullPath)) return null;
    const raw = fs.readFileSync(fullPath, "utf-8");
    const body = stripPromptHeader(raw);
    return body.length > 0 ? body : null;
  } catch {
    return null;
  }
}

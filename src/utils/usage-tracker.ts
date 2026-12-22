import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./cache.js";

export type UsageProviderKey =
  | "brightDataSerp"
  | "serperSerp"
  | "openPageRankDomains"
  | "pageSpeedCalls"
  | "geminiCalls"
  | "auditsRunThisMonth";

export interface MonthlyUsageRecord {
  month: string;
  updatedAt: string;
  brightDataSerp: number;
  serperSerp: number;
  openPageRankDomains: number;
  pageSpeedCalls: number;
  geminiCalls: number;
  auditsRunThisMonth: number;
}

export const USAGE_CAPS = {
  brightDataSerp: 5000,
  serperSerp: 2500,
  openPageRankDomains: 30000,
} as const;

export function getCurrentMonthKey(now: Date = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getUsageFilePath(customPath?: string, now: Date = new Date()): string {
  if (customPath) return customPath;
  const envFile = process.env["MAGNIFY_USAGE_FILE"]?.trim();
  if (envFile) return path.resolve(envFile);
  return path.resolve(process.cwd(), "data", `usage-${getCurrentMonthKey(now)}.json`);
}

function emptyUsage(month: string): MonthlyUsageRecord {
  return {
    month,
    updatedAt: new Date().toISOString(),
    brightDataSerp: 0,
    serperSerp: 0,
    openPageRankDomains: 0,
    pageSpeedCalls: 0,
    geminiCalls: 0,
    auditsRunThisMonth: 0,
  };
}

export async function loadMonthlyUsage(
  customPath?: string,
  now: Date = new Date(),
): Promise<MonthlyUsageRecord> {
  const month = getCurrentMonthKey(now);
  const filePath = getUsageFilePath(customPath, now);
  try {
    if (!fs.existsSync(filePath)) return emptyUsage(month);
    const raw = await fsp.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<MonthlyUsageRecord>;
    return {
      month: typeof parsed.month === "string" ? parsed.month : month,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      brightDataSerp: Number(parsed.brightDataSerp) || 0,
      serperSerp: Number(parsed.serperSerp) || 0,
      openPageRankDomains: Number(parsed.openPageRankDomains) || 0,
      pageSpeedCalls: Number(parsed.pageSpeedCalls) || 0,
      geminiCalls: Number(parsed.geminiCalls) || 0,
      auditsRunThisMonth: Number(parsed.auditsRunThisMonth) || 0,
    };
  } catch {
    return emptyUsage(month);
  }
}

let writeQueue: Promise<void> = Promise.resolve();

export async function recordApiUsage(
  provider: UsageProviderKey,
  units = 1,
  customPath?: string,
  now: Date = new Date(),
): Promise<MonthlyUsageRecord> {
  const safeUnits = Math.max(0, Math.round(units));
  const run = async (): Promise<MonthlyUsageRecord> => {
    const filePath = getUsageFilePath(customPath, now);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    const current = await loadMonthlyUsage(customPath, now);
    current[provider] = (current[provider] || 0) + safeUnits;
    current.updatedAt = new Date().toISOString();
    await writeFileAtomic(filePath, JSON.stringify(current, null, 2));
    return current;
  };

  const next = writeQueue.then(run, run);
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function resetMonthlyUsage(
  customPath?: string,
  now: Date = new Date(),
): Promise<MonthlyUsageRecord> {
  const month = getCurrentMonthKey(now);
  const filePath = getUsageFilePath(customPath, now);
  const fresh = emptyUsage(month);
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomic(filePath, JSON.stringify(fresh, null, 2));
  return fresh;
}

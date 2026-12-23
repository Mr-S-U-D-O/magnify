import { z } from "zod";
import type {
  AuditRecord,
  LeadRecord,
  OperatorRecord,
  StoragePorts,
} from "../../../core/ports/repositories.js";
import { DEFAULT_PROMPTS, type PromptFileName } from "../../../prompts/default-prompts.js";

export interface ReadinessContext {
  hasPsiKey: boolean;
  hasSerpKey: boolean;
  hasGeminiKey: boolean;
  hasTallyUrl: boolean;
}

export interface OutreachApiConfig {
  getPorts: (env: unknown) => StoragePorts;
  getOperatorEmail: (env: unknown) => string;
  getAppBaseUrl: (env: unknown) => string;
  getEncryptionKey: (env: unknown) => string;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  getTokenSecret: (env: unknown) => string;
  getGeminiApiKey?: (env: unknown) => string | undefined;
  getGeminiModel?: (env: unknown) => string | undefined;
  onGeminiUsage?: (units: number, env: unknown, operatorId: string) => Promise<void> | void;
  getReadinessContext?: (env: unknown) => ReadinessContext;
  onOperatorUpdated?: (operator: OperatorRecord, env: unknown) => Promise<void> | void;
  onRunFullAudit?: (
    lead: LeadRecord,
    op: OperatorRecord,
    env: unknown,
  ) => Promise<{ jobId?: string; job?: unknown } | void>;
  onDeleteLeadCleanup?: (domain: string, slugs: string[], env: unknown) => Promise<void>;
  onResetAllCleanup?: (env: unknown) => Promise<void>;
  loadPromptTemplate?: (filename: string) => string | null;
  loadBriefPdfBytes?: (audit: AuditRecord, lead: LeadRecord) => Promise<Uint8Array | null>;
  fetchFn?: typeof fetch;
}

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a valid #RRGGBB hex color");

export const UpdateOperatorSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  agencyName: z.string().min(1).max(80).optional(),
  agencyTagline: z.string().max(160).nullable().optional(),
  agencyWebsite: z.string().max(200).nullable().optional(),
  agencyPhone: z.string().max(60).nullable().optional(),
  physicalPostalAddress: z.string().max(300).optional(),
  bookingLink: z.string().max(300).nullable().optional(),
  dailySendCap: z.number().int().min(1).max(200).optional(),
  sendWindowStartUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  sendWindowEndUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  timezone: z.string().min(1).max(80).optional(),
  accentColor: HexColorSchema.optional(),
  primaryDark: HexColorSchema.optional(),
});

export const CreateLeadSchema = z.object({
  url: z.string().min(1),
  companyName: z.string().optional(),
  industryVertical: z.string().optional(),
  targetKeyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().default("za"),
  contactName: z.string().optional(),
  contactEmail: z.string().email().optional(),
  contactTitle: z.string().optional(),
});

export const ImportCsvSchema = z.object({
  csvText: z.string().min(1),
  defaultCountry: z.string().default("za"),
});

export const PatchLeadSchema = z.object({
  companyName: z.string().optional(),
  industryVertical: z.string().optional(),
  ownerNotes: z.string().optional(),
  tagsJson: z.string().optional(),
});

export const StateTransitionSchema = z.object({
  toState: z.string().min(1),
});

export const AddContactSchema = z.object({
  fullName: z.string().optional(),
  firstName: z.string().optional(),
  roleTitle: z.string().optional(),
  email: z.string().email(),
  isPrimary: z.boolean().optional(),
});

export const PatchContactSchema = z.object({
  fullName: z.string().max(160).optional(),
  firstName: z.string().max(80).optional(),
  roleTitle: z.string().max(120).optional(),
  email: z.string().email().optional(),
  isPrimary: z.boolean().optional(),
});

export const ClassifyReplySchema = z.object({
  classification: z.enum([
    "positive",
    "neutral",
    "info_request",
    "objection",
    "not_now",
    "ooo",
    "negative",
    "unsubscribe",
    "bounce",
  ]),
});

export const ReplyDraftSchema = z.object({
  bodyText: z.string().min(1),
  subject: z.string().optional(),
});

export const CreateDealSchema = z.object({
  leadId: z.string().min(1),
  primaryContactId: z.string().nullable().optional(),
  attributedCampaignId: z.string().nullable().optional(),
  stage: z
    .enum(["meeting_booked", "proposal_sent", "client_won", "client_lost"])
    .default("meeting_booked"),
  title: z.string().min(1),
  oneTimeValueCents: z.number().int().min(0).default(0),
  mrrValueCents: z.number().int().min(0).default(0),
  currency: z.string().default("ZAR"),
  notes: z.string().optional(),
});

export const UpdateDealSchema = z.object({
  stage: z.enum(["meeting_booked", "proposal_sent", "client_won", "client_lost"]).optional(),
  title: z.string().min(1).optional(),
  mrrValueCents: z.number().int().min(0).optional(),
  oneTimeValueCents: z.number().int().min(0).optional(),
  notes: z.string().optional(),
  lossReason: z.string().nullable().optional(),
});

export const CreateSuppressionSchema = z.object({
  entryType: z.enum(["email", "domain"]),
  value: z.string().min(1),
  reason: z
    .enum(["unsubscribed", "hard_bounce", "negative_reply", "manual_block", "competitor_or_client"])
    .optional(),
});

export const SheetBulkSchema = z.object({
  leadIds: z.array(z.string().min(1)).min(1),
  action: z.enum(["delete", "run_full_audit", "set_stage"]),
  stage: z
    .enum([
      "new",
      "queued_for_audit",
      "rejected",
      "audited",
      "ready_for_outreach",
      "in_sequence",
      "replied_positive",
      "replied_neutral",
      "replied_negative",
      "bounced",
      "unsubscribed",
      "tally_submitted",
      "meeting_booked",
      "proposal_sent",
      "client_won",
      "client_lost",
      "nurture",
    ])
    .optional(),
});

export const GenerateSheetEmailSchema = z.object({
  mode: z.enum(["email1_brief", "followup_microsite"]).default("email1_brief"),
  instructions: z.string().optional(),
  currentSubject: z.string().optional(),
  currentBody: z.string().optional(),
});

export const SheetEmailStatusSchema = z.object({
  emailStatus: z.enum([
    "not_drafted",
    "email_1_ready",
    "email_1_sent",
    "replied",
    "followup_ready",
    "followup_sent",
    "bounced",
  ]),
  subject: z.string().optional(),
  bodyText: z.string().optional(),
});

export const SheetGmailDraftSchema = z.object({
  mode: z.enum(["email1_brief", "followup_microsite"]).default("email1_brief"),
  subject: z.string().min(1),
  bodyText: z.string().min(1),
});

export function parseBoundedPagination(
  limitParam: string | undefined,
  offsetParam: string | undefined,
): { limit: number; offset: number } {
  const parsedLimit = limitParam ? Number(limitParam) : 200;
  const parsedOffset = offsetParam ? Number(offsetParam) : 0;
  const limit = Number.isFinite(parsedLimit)
    ? Math.max(1, Math.min(200, Math.floor(parsedLimit)))
    : 200;
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.floor(parsedOffset)) : 0;
  return { limit, offset };
}

export function groupByLeadId<T extends { leadId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    let list = map.get(item.leadId);
    if (!list) {
      list = [];
      map.set(item.leadId, list);
    }
    list.push(item);
  }
  return map;
}

export function createOutreachHelpers(config: OutreachApiConfig) {
  const resolveOp = async (c: { env: unknown }) => {
    const ports = config.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(config.getOperatorEmail(c.env));
    return { ports, op };
  };

  const resolvePromptTemplate = (filename: PromptFileName): string => {
    const loaded = config.loadPromptTemplate?.(filename);
    return loaded && loaded.trim().length > 0 ? loaded : DEFAULT_PROMPTS[filename];
  };

  const resolveGeminiHooks = (env: unknown, operatorId: string) => {
    const apiKey = config.getGeminiApiKey?.(env);
    const model = config.getGeminiModel?.(env);
    return {
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(model !== undefined ? { model } : {}),
      onUsage: config.onGeminiUsage
        ? (units: number) => config.onGeminiUsage!(units, env, operatorId)
        : undefined,
    };
  };

  return { resolveOp, resolvePromptTemplate, resolveGeminiHooks };
}

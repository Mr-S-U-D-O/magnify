import type { NotificationKind, NotificationRecord, StoragePorts } from "../core/ports/repositories.js";

export async function createOperatorNotification(
  ports: StoragePorts,
  input: {
    operatorId: string;
    kind: NotificationKind;
    leadId?: string | null;
    outreachEmailId?: string | null;
    message: string;
  },
): Promise<NotificationRecord> {
  return ports.notifications.create({
    operatorId: input.operatorId,
    kind: input.kind,
    leadId: input.leadId ?? null,
    outreachEmailId: input.outreachEmailId ?? null,
    message: input.message,
  });
}

export function buildDailyDigestSummary(input: {
  agencyName: string;
  draftsReadyCount: number;
  repliesCount: number;
  bouncesCount: number;
  appBaseUrl: string;
}): { subject: string; bodyText: string } {
  const base = input.appBaseUrl.replace(/\/+$/, "");
  return {
    subject: `[${input.agencyName}] Daily Outreach Digest: ${input.draftsReadyCount} draft(s) ready`,
    bodyText: [
      `Daily Outreach Summary for ${input.agencyName}`,
      `- Drafts ready to review & send in Gmail: ${input.draftsReadyCount}`,
      `- New replies detected: ${input.repliesCount}`,
      `- Bounces detected: ${input.bouncesCount}`,
      "",
      `Open Inbox & Pipeline: ${base}/#/inbox`,
    ].join("\n"),
  };
}

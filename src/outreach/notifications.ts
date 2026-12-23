import type { NotificationKind, NotificationRecord, StoragePorts } from "../core/ports/repositories.js";

export async function createOperatorNotification(
  ports: StoragePorts,
  input: {
    operatorId: string;
    kind: NotificationKind;
    leadId?: string | null;
    outreachEmailId?: string | null;
    message: string;
    dedupeWindowHours?: number;
  },
): Promise<NotificationRecord | null> {
  return ports.notifications.createIfNotRecent(
    {
      operatorId: input.operatorId,
      kind: input.kind,
      leadId: input.leadId ?? null,
      outreachEmailId: input.outreachEmailId ?? null,
      message: input.message,
    },
    input.dedupeWindowHours ?? 24,
  );
}

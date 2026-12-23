import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  createOutreachHelpers,
  UpdateOperatorSchema,
  type OutreachApiConfig,
} from "./shared.js";

export function createOperatorRoutes(config: OutreachApiConfig) {
  const app = new Hono();
  const { resolveOp } = createOutreachHelpers(config);

  app.get("/operator", async (c) => {
    const { op } = await resolveOp(c);
    return c.json({ operator: op });
  });

  app.put("/operator", zValidator("json", UpdateOperatorSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const updated = await ports.operators.update(op.id, body);
    if (config.onOperatorUpdated) {
      try {
        await Promise.resolve(config.onOperatorUpdated(updated, c.env));
      } catch (err) {
        console.warn(
          `[Operator WARN] onOperatorUpdated hook failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return c.json({ ok: true, operator: updated });
  });

  app.get("/system/readiness", async (c) => {
    const { ports, op } = await resolveOp(c);
    const conns = await ports.oauth.listByOperator(op.id);
    const ctx = config.getReadinessContext?.(c.env);
    const connectedConn = conns.find((cn) => cn.status === "connected") ?? null;

    const brandingConfigured = Boolean(
      op.agencyName?.trim() &&
        (op.agencyWebsite?.trim() || op.agencyPhone?.trim() || op.email?.trim()),
    );
    const postalAddressSet = op.physicalPostalAddress.trim().length >= 8;
    const bookingLinkSet = Boolean(op.bookingLink?.trim() || ctx?.hasTallyUrl);
    const gmailConnected = Boolean(connectedConn);
    const templatesReady = true;
    const auditsApiReady = ctx
      ? Boolean(ctx.hasPsiKey || ctx.hasSerpKey || ctx.hasGeminiKey)
      : true;

    const checks = {
      brandingConfigured,
      postalAddressSet,
      bookingLinkSet,
      gmailConnected,
      templatesReady,
      auditsApiReady,
    };
    const missingItems = Object.entries(checks)
      .filter(([, ok]) => !ok)
      .map(([k]) => k);

    return c.json({
      ready: missingItems.length === 0,
      ...checks,
      checks,
      missingItems,
      senderEmail: connectedConn?.senderEmail ?? null,
    });
  });

  app.get("/notifications", async (c) => {
    const { ports, op } = await resolveOp(c);
    const notifications = await ports.notifications.listUnread(op.id);
    return c.json({ notifications });
  });

  app.post("/notifications/:id/read", async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const unread = await ports.notifications.listUnread(op.id);
    if (!unread.some((n) => n.id === id)) {
      return c.json({ error: "Notification not found" }, 404);
    }
    await ports.notifications.markRead(id);
    return c.json({ ok: true });
  });

  return app;
}

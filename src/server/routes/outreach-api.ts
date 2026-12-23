import { Hono } from "hono";
import { createInboxCrmRoutes } from "./outreach/inbox-crm-routes.js";
import { createLeadsRoutes } from "./outreach/leads-routes.js";
import { createOperatorRoutes } from "./outreach/operator-routes.js";
import { type OutreachApiConfig, type ReadinessContext } from "./outreach/shared.js";
import { createSheetRoutes } from "./outreach/sheet-routes.js";

export type { OutreachApiConfig, ReadinessContext };

export function createOutreachApiRoutes(config: OutreachApiConfig) {
  const app = new Hono();
  app.route("/", createOperatorRoutes(config));
  app.route("/", createSheetRoutes(config));
  app.route("/", createLeadsRoutes(config));
  app.route("/", createInboxCrmRoutes(config));
  return app;
}

import type { EmailTemplateRecord, StoragePorts } from "../core/ports/repositories.js";

export interface SeedOutreachTemplate {
  stepOrder: number;
  delayDays: number;
  replyInSameThread: boolean;
  name: string;
  subjectTemplate: string;
  bodyTextTemplate: string;
}

export const SEED_OUTREACH_TEMPLATES: SeedOutreachTemplate[] = [
  {
    stepOrder: 1,
    delayDays: 0,
    replyInSameThread: false,
    name: "Step 1 (Day 0) — Verified Finding + Interactive Teardown",
    subjectTemplate: "{{domain}} — quick note on {{top_finding_1}}",
    bodyTextTemplate: [
      'Hi {{first_name | default:"there"}},',
      "",
      "I ran a technical audit on {{domain}} and noticed something specific: {{top_finding_evidence}}.",
      "",
      "I put together a private 2-minute interactive teardown for {{company_name | default:\"your team\"}} ({{health_score}}/100) with copy-paste fixes you can hand straight to your developer:",
      "{{lead_magnet_url}}",
      "",
      "If it's useful and you'd like to walk through the 30-day roadmap together, you can book 30 minutes directly from that page.",
    ].join("\n"),
  },
  {
    stepOrder: 2,
    delayDays: 3,
    replyInSameThread: true,
    name: "Step 2 (Day 3) — Quick-Win Fix Pack Follow-Up",
    subjectTemplate: "Re: {{domain}} — quick note on {{top_finding_1}}",
    bodyTextTemplate: [
      'Hi {{first_name | default:"there"}},',
      "",
      "Following up in case my first note got buried. The fastest win we flagged for {{domain}} is: {{quick_win_fix}}.",
      "",
      "The ready-to-paste snippet is waiting on your audit page here: {{lead_magnet_url}}",
    ].join("\n"),
  },
  {
    stepOrder: 3,
    delayDays: 7,
    replyInSameThread: true,
    name: "Step 3 (Day 7) — Competitor Contrast",
    subjectTemplate: "Re: {{domain}} — quick note on {{top_finding_1}}",
    bodyTextTemplate: [
      'Hi {{first_name | default:"there"}},',
      "",
      "{{#if top_competitor}}When we benchmarked {{domain}} against {{top_competitor}}, they were capturing buyer searches across {{missing_pages_count}} commercial topics missing from your site. {{/if}}{{revenue_leak_summary}}.",
      "",
      "The side-by-side comparison and 2-page Executive Brief PDF are both here: {{lead_magnet_url}}",
    ].join("\n"),
  },
  {
    stepOrder: 4,
    delayDays: 14,
    replyInSameThread: true,
    name: "Step 4 (Day 14) — Clean Breakup",
    subjectTemplate: "Re: {{domain}} — quick note on {{top_finding_1}}",
    bodyTextTemplate: [
      'Hi {{first_name | default:"there"}},',
      "",
      "Looks like timing isn't right at the moment, so I won't follow up again.",
      "",
      "I'll leave your {{company_name | default:\"site\"}} teardown and copy-paste fix pack open here whenever you're ready: {{lead_magnet_url}}",
    ].join("\n"),
  },
];

export const DEFAULT_SEQUENCE_NAME = "Default 4-Step Audit Sequence";

export async function ensureDefaultOutreachSeed(
  ports: StoragePorts,
  operatorId: string,
): Promise<{ templatesSeeded: number; campaignSeeded: boolean }> {
  let templatesSeeded = 0;
  let campaignSeeded = false;

  let templates = await ports.outreach.listTemplates(operatorId);
  const seededByOrder = new Map<number, EmailTemplateRecord>();

  if (templates.length === 0) {
    const created: EmailTemplateRecord[] = [];
    for (const seed of SEED_OUTREACH_TEMPLATES) {
      const tpl = await ports.outreach.createTemplate({
        operatorId,
        name: seed.name,
        subjectTemplate: seed.subjectTemplate,
        bodyTextTemplate: seed.bodyTextTemplate,
        includeTrackingPixel: false,
      });
      created.push(tpl);
      seededByOrder.set(seed.stepOrder, tpl);
      templatesSeeded += 1;
    }
    templates = created;
  } else {
    for (const seed of SEED_OUTREACH_TEMPLATES) {
      const match = templates.find((t) => t.name === seed.name);
      if (match) seededByOrder.set(seed.stepOrder, match);
    }
  }

  const [campaigns, conns] = await Promise.all([
    ports.outreach.listCampaigns(operatorId),
    ports.oauth.listByOperator(operatorId),
  ]);
  const connected = conns.find((c) => c.status === "connected");

  if (campaigns.length === 0 && connected && templates.length > 0) {
    const camp = await ports.outreach.createCampaign({
      operatorId,
      oauthConnectionId: connected.id,
      name: DEFAULT_SEQUENCE_NAME,
      dailyLimit: 25,
      trackOpens: false,
    });
    if (camp.status !== "draft") {
      await ports.outreach.updateCampaign(camp.id, { status: "draft" });
    }
    for (let i = 0; i < SEED_OUTREACH_TEMPLATES.length; i++) {
      const seed = SEED_OUTREACH_TEMPLATES[i]!;
      const tpl = seededByOrder.get(seed.stepOrder) ?? templates[Math.min(i, templates.length - 1)]!;
      await ports.outreach.addCampaignStep({
        campaignId: camp.id,
        stepOrder: seed.stepOrder,
        delayDays: seed.delayDays,
        replyInSameThread: seed.replyInSameThread,
        templateId: tpl.id,
      });
    }
    campaignSeeded = true;
  }

  return { templatesSeeded, campaignSeeded };
}

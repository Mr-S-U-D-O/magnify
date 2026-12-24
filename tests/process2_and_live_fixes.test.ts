import fsp from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { runContactDiscovery } from "../src/modules/contact-discovery.js";
import {
  decodeCfEmail,
  discoverContactsFromHtml,
  extractSaPhoneChannels,
} from "../src/modules/contact-parser.js";
import {
  enrichDecisionMakerFromSerp,
  extractOnSiteDecisionMaker,
} from "../src/modules/decision-maker.js";
import { generateOutreachEmailPair } from "../src/outreach/ai-email-writer.js";
import { buildWhatsAppOutreachUrl } from "../src/outreach/whatsapp-helper.js";
import {
  renderComparisonBarsSvg,
  renderSiteGapDiagramSvg,
} from "../src/pdf/diagrams.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { DEFAULT_PROMPTS } from "../src/prompts/default-prompts.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import type { SerpProvider, SerpSearchResponse } from "../src/serp/types.js";
import type {
  BrowserReconData,
  CruxData,
  DnsHygieneData,
  MdnObservatoryData,
  OpenPageRankData,
  PageSpeedData,
  RdapData,
  SitemapAiReadinessData,
  Stage1Modules,
} from "../src/types/audit.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

function encodeCfEmail(email: string, key = 0x2a): string {
  let hex = key.toString(16).padStart(2, "0");
  for (let i = 0; i < email.length; i++) {
    hex += (email.charCodeAt(i) ^ key).toString(16).padStart(2, "0");
  }
  return hex;
}

describe("Process 2 + Live-Run Polish Fixes", () => {
  it("1. Decodes Cloudflare cfemail & [at] obfuscation, quarantines agency footer, and stores only observed emails", () => {
    const cfHex = encodeCfEmail("owner@acme.co.za");
    expect(decodeCfEmail(cfHex)).toBe("owner@acme.co.za");

    const html = `
      <html><body>
        <a href="/cdn-cgi/l/email-protection#${cfHex}">Email Owner</a>
        <p>Quotes: quotes [at] acme [dot] co [dot] za</p>
        <p>General: info@acme.co.za</p>
        <footer>Website designed by Pixel Studio (hello@webstudio.co.za)</footer>
      </body></html>
    `;
    const contacts = discoverContactsFromHtml(html, "https://acme.co.za/contact", "acme.co.za");
    const emails = contacts.map((c) => c.email);

    expect(emails).toContain("owner@acme.co.za");
    expect(emails).toContain("quotes@acme.co.za");
    expect(emails).toContain("info@acme.co.za");
    expect(emails).not.toContain("hello@webstudio.co.za");
    expect(emails.length).toBe(3);
  });

  it("2. Extracts SA POPIA Information Officer with Afrikaans multi-part surname and ignores testimonials/suburbs", async () => {
    const homeHtml = `
      <html><body>
        <section class="testimonials">
          <h2>What people say</h2>
          <blockquote>Great job! — Sarah Jenkins, Fourways, Johannesburg</blockquote>
        </section>
      </body></html>
    `;
    const privacyHtml = `
      <html><body>
        <h1>Privacy &amp; POPIA Policy</h1>
        <p>Information Officer: Johan van der Merwe (Managing Director)</p>
      </body></html>
    `;

    const dm = await extractOnSiteDecisionMaker({
      pages: [
        { url: "https://acme.co.za/", html: homeHtml, bucket: "home" },
        { url: "https://acme.co.za/privacy-policy", html: privacyHtml, bucket: "popia" },
      ],
      contacts: [],
      businessName: "Acme Roofing",
    });

    expect(dm).not.toBeNull();
    expect(dm?.fullName).toBe("Johan van der Merwe");
    expect(dm?.firstName).toBe("Johan");
    expect(dm?.source).toBe("popia_officer");
    expect(dm?.fullName).not.toBe("Sarah Jenkins");
  });

  it("3. Extracts plain-text WhatsApp (+27810169752), excludes 086 fax, emits WHATSAPP_TEXT_ONLY, and builds wa.me outreach URL", async () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const channels = extractSaPhoneChannels([
      {
        text: "Cell / Office: +27 66 483 9123 Whats App: +27 81 016 9752 Fax: 086 555 1234",
      },
    ]);

    expect(channels.whatsappTextNumber).toBe("+27810169752");
    expect(channels.whatsappClickableUrl).toBeNull();
    expect(channels.mobileNumbers).toContain("+27664839123");
    expect(channels.mobileNumbers).toContain("+27810169752");
    expect(channels.mobileNumbers).not.toContain("+27865551234");
    expect(channels.landlineNumbers).not.toContain("+27865551234");

    const cd = await runContactDiscovery(
      target,
      [{ url: "https://theroofco.co.za/", html: "<html><body><p>Whats App: +27 81 016 9752</p></body></html>" }],
      {
        fetchFn: vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch,
      },
    );
    expect(
      cd.data?.contactDiagnostics?.some((d) => d.code === "WHATSAPP_TEXT_ONLY"),
    ).toBe(true);

    const waUrl = buildWhatsAppOutreachUrl(channels.primaryOutreachPhone, {
      firstName: "David",
      businessName: "The Roofing Co",
      domain: "theroofco.co.za",
      topFinding: "WhatsApp number is plain text",
      operatorName: "Mosa",
    });
    expect(waUrl).toMatch(/^https:\/\/wa\.me\/27810169752\?text=/);
    expect(decodeURIComponent(waUrl!)).toContain("Hi David,");
  });

  it("4. Conditional LinkedIn fallback skips SERP when on-site DM exists, enforces 4-point guard, and greets 'Hi David,' in Email 1", async () => {
    const spySkip = vi.fn<SerpProvider["search"]>();
    const skipped = await enrichDecisionMakerFromSerp({
      existingDecisionMaker: {
        fullName: "Johan van der Merwe",
        firstName: "Johan",
        roleTitle: "Managing Director",
        confidence: "high",
        source: "popia_officer",
        evidenceQuote: "Information Officer: Johan van der Merwe",
        sourceUrl: "https://theroofco.co.za/privacy",
        linkedinUrl: null,
      },
      serpProvider: { name: "mock", search: spySkip },
      cleanBusinessName: "The Roofing Co",
      registrableDomain: "theroofco.co.za",
      metro: "Johannesburg",
    });
    expect(spySkip).not.toHaveBeenCalled();
    expect(skipped?.fullName).toBe("Johan van der Merwe");

    const serpRes: SerpSearchResponse = {
      engine: "google",
      query: "site:linkedin.com/in",
      country: "za",
      localPack: [],
      organic: [
        {
          position: 1,
          title: "Mark Former - Former Director - The Roofing Co | LinkedIn",
          url: "https://za.linkedin.com/in/mark-former",
          domain: "linkedin.com",
          snippet: "Former Director at The Roofing Co in Johannesburg, South Africa.",
        },
        {
          position: 2,
          title: "John Smith - Owner - The Roofing Co | LinkedIn",
          url: "https://www.linkedin.com/in/john-smith-us",
          domain: "linkedin.com",
          snippet: "Owner at The Roofing Co in Dallas, Texas, United States.",
        },
        {
          position: 3,
          title: "David Botha - Managing Director - The Roofing Co | LinkedIn",
          url: "https://za.linkedin.com/in/david-botha-roofing",
          domain: "linkedin.com",
          snippet: "Managing Director at The Roofing Co · Johannesburg, Gauteng, South Africa.",
        },
      ],
    };

    const spyRun = vi.fn<SerpProvider["search"]>(async () =>
      makeModuleResult("serpGoogle", "ok", serpRes, Date.now()),
    );
    const enriched = await enrichDecisionMakerFromSerp({
      existingDecisionMaker: null,
      serpProvider: { name: "mock", search: spyRun },
      cleanBusinessName: "The Roofing Co",
      registrableDomain: "theroofco.co.za",
      metro: "Johannesburg",
    });

    expect(spyRun).toHaveBeenCalledTimes(1);
    expect(enriched?.fullName).toBe("David Botha");
    expect(enriched?.firstName).toBe("David");
    expect(enriched?.linkedinUrl).toBe("https://za.linkedin.com/in/david-botha-roofing");

    const email1 = await generateOutreachEmailPair({
      mode: "email1_brief",
      domain: "theroofco.co.za",
      companyName: "The Roofing Co",
      firstName: enriched?.firstName ?? null,
      micrositeUrl: "https://app.example/r/theroofco",
      senderName: "Mosa",
      senderAgency: "Magnify",
    });
    expect(email1.bodyText.startsWith("Hi David,")).toBe(true);
  });

  it("5. Live PDF/UI/Prompt fixes: Page 5 collapses empty OPR chart, Page 4 fits rating, Page 7 stacks gap labels, and prompt forbids jargon", async () => {
    // 5a. Page 4 GBP reviews SVG widens gutter and renders full rating
    const reviewsSvg = renderComparisonBarsSvg(
      "Google Business Profile reviews (you vs. rivals)",
      [{ label: "The Roofing Co", value: 39, subLabel: "4.5/5 rating", isClient: true }],
      "reviews",
      "The Roofing Co",
      "#FE8C08",
    );
    expect(reviewsSvg).toContain("39 reviews (4.5/5 rating)");

    // 5b. Page 7 Site Architecture Gap SVG separates topic label and path onto stacked <text> lines
    const gapSvg = renderSiteGapDiagramSvg(6, [
      { label: "Roof Leak Repairs", path: "/services/leak-repair-foundations" },
    ]);
    expect(gapSvg).toContain(">Roof Leak Repairs</text>");
    expect(gapSvg).toContain(">/services/leak-repair-foundatio");

    // 5c. Page 5 collapses empty OPR bar chart when all values are null/Unindexed
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const now = Date.now();
    const modules: Stage1Modules = {
      browserRecon: makeModuleResult<BrowserReconData>(
        "browserRecon",
        "ok",
        {
          httpStatus: 200,
          finalUrl: "https://theroofco.co.za",
          redirected: false,
          headers: {
            server: null,
            xPoweredBy: null,
            cfRay: null,
            xVercelId: null,
            strictTransportSecurity: null,
            contentSecurityPolicy: null,
          },
          cmsAndStack: [],
          trackingPixels: [],
          title: "The Roofing Co",
          titleLength: 14,
          metaDescription: "Roofing",
          metaDescriptionLength: 7,
          canonicalUrl: "https://theroofco.co.za",
          h1: ["Roofing"],
          h1Count: 1,
          h2Count: 1,
          hasViewportMeta: true,
          brokenAssetCount: 0,
          hasMixedContent: false,
          schemaTypes: [],
          navLinks: [],
        },
        now,
      ),
      pagespeed: makeModuleResult<PageSpeedData>("pagespeed", "skipped", null, now),
      crux: makeModuleResult<CruxData>("crux", "skipped", null, now),
      dnsHygiene: makeModuleResult<DnsHygieneData>("dnsHygiene", "skipped", null, now),
      mdnObservatory: makeModuleResult<MdnObservatoryData>("mdnObservatory", "skipped", null, now),
      openPageRank: makeModuleResult<OpenPageRankData>("openPageRank", "skipped", null, now),
      rdap: makeModuleResult<RdapData>("rdap", "skipped", null, now),
      sitemapAiReadiness: makeModuleResult<SitemapAiReadinessData>(
        "sitemapAiReadiness",
        "skipped",
        null,
        now,
      ),
    };
    const healthScore = computeHealthScore(modules);
    const v3HealthScore = computeV3HealthScore({ modules });
    const dossierHtml = renderFullDossierHtml({
      report: {
        schemaVersion: "3.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 1000,
        stage1: {
          schemaVersion: "1.0.0",
          generatedAt: new Date().toISOString(),
          totalDurationMs: 500,
          target,
          healthScore,
          v3HealthScore,
          modules,
        },
        stage2: {
          query: {
            query: "roof repairs Boksburg",
            primaryQuery: "roof repairs Boksburg",
            queriesUsed: ["roof repairs Boksburg"],
            businessScope: "local",
            requestedScope: "local",
            country: "za",
            city: "Boksburg",
            source: "inferred_taxonomy",
            confidence: "high",
            rationale: "Taxonomy",
          },
          googleSerp: makeModuleResult<SerpSearchResponse>("serpGoogle", "skipped", null, now),
          bingSerp: makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, now),
          selection: {
            prospectRanks: {
              googleRank: null,
              googleRankingUrl: null,
              bingRank: null,
              bingRankingUrl: null,
              googleLocalPackMentioned: false,
            },
            selectedCompetitors: [],
            backupCandidates: [],
            filteredOut: [],
          },
        },
        stage3: {
          matrix: [],
          competitors: [],
          pageGapDiff: { status: "insufficient_data", reason: "None", gaps: [] },
        },
      },
      logoDataUri: null,
      assets: {
        desktopHero: null,
        mobileHero: null,
        desktopAnnotated: null,
        mobileAnnotated: null,
        crop1: null,
        crop2: null,
        competitor1Desktop: null,
        competitor1Mobile: null,
      },
      bundle: {
        prospectDomain: "theroofco.co.za",
        normalizedUrl: "https://theroofco.co.za",
        targetQuery: "roof repairs Boksburg",
        city: "Boksburg",
        country: "za",
        generatedAt: new Date().toISOString(),
        healthScore,
        verifiedFacts: {
          securityAndEmail: {
            mdnGrade: "C",
            mdnFailedTests: 2,
            missingSecurityHeaders: [],
            emailHost: "Google",
            spfStatus: "pass",
            dmarcStatus: "missing",
            recommendedDmarcRecord: null,
          },
          onPageAndAi: {
            cmsAndStack: [],
            trackingPixels: [],
            title: "The Roofing Co",
            titleLength: 14,
            metaDescriptionLength: 7,
            h1Count: 1,
            hasViewportMeta: true,
            schemaTypes: [],
            hasLocalOrOrgSchema: false,
            hasLlmsTxt: false,
            blockedAiBots: [],
            sitemapFound: true,
            totalUrlsSampled: 5,
            daysSinceLastUpdate: 5,
            domainAgeYears: 3,
            notableSubdomains: [],
          },
          serpAndCompetitors: {
            googleRank: null,
            bingRank: null,
            googleLocalPackMentioned: false,
            competitorMatrix: [
              {
                domain: "theroofco.co.za",
                role: "prospect",
                googleRank: null,
                bingRank: null,
                mobilePerformance: { value: 60, display: "60/100", status: "ok" },
                mobileLcp: { value: "4.2s", display: "4.2s", status: "ok" },
                openPageRank: { value: null, display: "Skipped", status: "skipped" },
                securityGrade: { value: "C", display: "C", status: "ok" },
                dmarcStatus: { value: "missing", display: "Missing", status: "ok" },
                cms: { value: "WordPress", display: "WordPress", status: "ok" },
                hasLocalOrOrgSchema: { value: false, display: "No", status: "ok" },
                daysSinceLastUpdate: { value: 5, display: "5d", status: "ok" },
                sitemapUrlCount: { value: 5, display: "5", status: "ok" },
                navLinkCount: { value: 5, display: "5", status: "ok" },
              },
            ],
            missingMoneyPages: [],
          },
        },
        unavailableSignals: [],
        v3: { clientDisplayName: "The Roofing Co", visualAnnotations: [] },
      },
      dual: {
        source: "deterministic_fallback",
        brief: {
          coverHeadline: "The Roofing Co — Mobile load holding back Boksburg enquiries",
          brandSnapshot: "Roofing",
          executiveVerdict: "Slow load",
          competitorTakeaway: "Rivals load faster",
          topThreeFixes: [],
          dossierBridgeTeaser: "Details inside",
        },
        dossier: {
          executiveSummary: "Summary",
          keyTakeaways: ["A", "B", "C"],
          uxTeardownNarrative: "UX",
          speedNarrative: "Speed",
          onlineActivityNarrative: "Activity",
          competitorShowdownNarrative: "Showdown",
          technicalAndAiNarrative: "Tech",
          buyerDemandNarrative: "Demand",
          roadmapIntro: "Roadmap",
          roadmapFixes: [],
        },
      },
      branding: DEFAULT_BRANDING,
    });

    expect(dossierHtml).not.toContain("Website authority score (0–10 scale)");
    expect(dossierHtml).toContain("Domain authority scores were unavailable");

    // 5d. Prompt sync check
    const promptTxt = await fsp.readFile(
      path.join(process.cwd(), "prompts", "04-client-dual-narrative.txt"),
      "utf-8",
    );
    expect(promptTxt).toContain('"MDN Observatory"');
    expect(promptTxt).toContain('"Open PageRank"');
    expect(DEFAULT_PROMPTS["04-client-dual-narrative.txt"]).toContain('"MDN Observatory"');
    expect(DEFAULT_PROMPTS["04-client-dual-narrative.txt"]).toContain('"Open PageRank"');
  });
});

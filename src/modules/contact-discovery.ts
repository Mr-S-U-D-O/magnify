import type {
  ContactDiscoveryData,
  DiscoveryDiagnostic,
  ModuleResult,
  ModuleStatus,
  NormalizedTarget,
} from "../types/audit.js";
import { resolveMxOverDoh } from "../utils/edge-fetch.js";
import {
  DISPOSABLE_EMAIL_DOMAINS,
  detectEmailGateway,
  discoverContactsFromHtml,
  EMAIL_SYNTAX_RE,
  extractPhonesFromHtml,
  extractSaPhoneChannels,
  getEmailPriorityRank,
  type ContactVerificationStatus,
  type DiscoveredContact,
} from "./contact-parser.js";
import { extractOnSiteDecisionMaker } from "./decision-maker.js";

export {
  classifyEmailType,
  discoverContactsFromHtml,
  extractPhonesFromHtml,
  getEmailPriorityRank,
  type ContactEmailType,
  type ContactVerificationStatus,
  type DiscoveredContact,
  type ExtractedPhoneInfo,
} from "./contact-parser.js";

export interface EmailVerifierAdapter {
  readonly name: string;
  verify(email: string): Promise<{ status: ContactVerificationStatus; reason?: string }>;
}

/**
 * Safe $0 verification: RFC syntax + disposable domain filter + Cloudflare DoH MX lookup.
 * Edge-safe (uses `resolveMxOverDoh` with zero `node:fs`/`cache.ts` imports).
 * Never performs raw port-25 SMTP probing.
 */
export async function verifyEmailSyntaxAndMx(
  rawEmail: string,
  options: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<{ status: ContactVerificationStatus; provider: string; reason?: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_SYNTAX_RE.test(email)) {
    return { status: "invalid", provider: "syntax", reason: "Invalid email syntax" };
  }
  const domain = email.split("@")[1] ?? "";
  if (!domain || DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { status: "invalid", provider: "disposable_list", reason: "Disposable email domain" };
  }

  const mx = await resolveMxOverDoh(domain, {
    timeoutMs: options.timeoutMs ?? 6_000,
    fetchFn: options.fetchFn,
  });

  if (!mx.ok) {
    return { status: "unverified", provider: "dns_doh_mx", reason: mx.reason ?? "DoH lookup failed" };
  }
  if (!mx.hasMx) {
    return { status: "invalid", provider: "dns_doh_mx", reason: mx.reason ?? "No MX records found" };
  }
  return { status: "syntax_mx_ok", provider: "dns_doh_mx" };
}

export async function discoverAndVerifyContacts(input: {
  domain: string;
  pages: Array<{ url: string; html: string }>;
  verifierAdapter?: EmailVerifierAdapter;
  fetchFn?: typeof fetch;
}): Promise<DiscoveredContact[]> {
  const deduped = new Map<string, DiscoveredContact>();
  for (const p of input.pages) {
    for (const c of discoverContactsFromHtml(p.html, p.url, input.domain)) {
      if (!deduped.has(c.email)) deduped.set(c.email, c);
    }
  }

  const ordered = Array.from(deduped.values())
    .sort(
      (a, b) =>
        getEmailPriorityRank(a.email, a.emailType) - getEmailPriorityRank(b.email, b.emailType),
    )
    .slice(0, 10);

  const mxCache = new Map<
    string,
    { status: ContactVerificationStatus; provider: string }
  >();

  for (const contact of ordered) {
    const domain = contact.email.split("@")[1] ?? "";
    let check = mxCache.get(domain);
    if (!check) {
      const mxRes = await verifyEmailSyntaxAndMx(contact.email, {
        fetchFn: input.fetchFn,
      });
      check = { status: mxRes.status, provider: mxRes.provider };
      mxCache.set(domain, check);
    }
    contact.verificationStatus = check.status;
    contact.verificationProvider = check.provider;

    if (
      contact.verificationStatus === "syntax_mx_ok" &&
      input.verifierAdapter
    ) {
      const ext = await input.verifierAdapter.verify(contact.email).catch(() => null);
      if (ext) {
        contact.verificationStatus = ext.status;
        contact.verificationProvider = input.verifierAdapter.name;
      }
    }
  }

  const primary = ordered.find(
    (c) =>
      c.verificationStatus === "verified_deliverable" ||
      c.verificationStatus === "syntax_mx_ok",
  );
  if (primary) primary.isPrimary = true;

  return ordered;
}

function buildContactResult(
  status: ModuleStatus,
  data: ContactDiscoveryData | null,
  startedAtMs: number,
  reason?: string,
): ModuleResult<ContactDiscoveryData> {
  return {
    source: "contactDiscovery",
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startedAtMs),
    fromCache: false,
    ...(reason !== undefined ? { reason } : {}),
  };
}

export async function runContactDiscovery(
  target: NormalizedTarget,
  pages: Array<{ url: string; html: string; bucket?: string }>,
  options: {
    verifierAdapter?: EmailVerifierAdapter;
    fetchFn?: typeof fetch;
    extraTexts?: string[];
    teamSectionText?: string;
    contactSectionText?: string;
    jsonLdPersons?: Array<{ name: string; jobTitle: string | null }>;
    jsonLdPoisoned?: boolean;
    mxRecords?: string[];
    businessName?: string;
    geminiApiKey?: string;
    geminiModel?: string;
  } = {},
): Promise<ModuleResult<ContactDiscoveryData>> {
  const startedAtMs = Date.now();
  if (pages.length === 0) {
    return buildContactResult("skipped", null, startedAtMs, "No HTML pages captured for contact discovery");
  }

  try {
    const contacts = await discoverAndVerifyContacts({
      domain: target.registrableDomain,
      pages,
      verifierAdapter: options.verifierAdapter,
      fetchFn: options.fetchFn,
    });

    const phoneChannels = extractSaPhoneChannels([
      ...pages.map((p) => ({ html: p.html })),
      ...(options.extraTexts ?? []).map((t) => ({ text: t })),
    ]);

    const phonesByDigits = new Map<string, string>();
    let whatsappUrl: string | null = phoneChannels.whatsappClickableUrl;
    for (const p of pages) {
      const phoneInfo = extractPhonesFromHtml(p.html);
      if (!whatsappUrl && phoneInfo.whatsappUrl) {
        whatsappUrl = phoneInfo.whatsappUrl;
      }
      for (const ph of phoneInfo.phones) {
        const digits = ph.replace(/\D/g, "");
        if (digits && !phonesByDigits.has(digits)) {
          phonesByDigits.set(digits, ph);
        }
      }
    }
    for (const ph of [...phoneChannels.mobileNumbers, ...phoneChannels.landlineNumbers]) {
      const digits = ph.replace(/\D/g, "");
      if (digits && !phonesByDigits.has(digits)) {
        phonesByDigits.set(digits, ph);
      }
    }

    const decisionMaker = await extractOnSiteDecisionMaker({
      pages,
      teamSectionText: options.teamSectionText,
      contactSectionText: options.contactSectionText,
      jsonLdPersons: options.jsonLdPersons,
      jsonLdPoisoned: options.jsonLdPoisoned,
      contacts,
      businessName: options.businessName,
      geminiApiKey: options.geminiApiKey,
      geminiModel: options.geminiModel,
    });

    if (decisionMaker && contacts[0]) {
      if (!contacts[0].fullName) contacts[0].fullName = decisionMaker.fullName;
      if (!contacts[0].firstName) contacts[0].firstName = decisionMaker.firstName;
      if (!contacts[0].roleTitle && decisionMaker.roleTitle) {
        contacts[0].roleTitle = decisionMaker.roleTitle;
      }
    }

    const contactDiagnostics: DiscoveryDiagnostic[] = [];
    if (phoneChannels.whatsappTextNumber && !phoneChannels.whatsappClickableUrl) {
      contactDiagnostics.push({
        code: "WHATSAPP_TEXT_ONLY",
        severity: "high",
        clientTitle: "WhatsApp number is plain text instead of a 1-tap wa.me link",
        verifiedEvidence: `Found plain-text WhatsApp number ${phoneChannels.whatsappTextNumber} with no clickable wa.me button.`,
        businessImpact:
          "Mobile visitors have to copy-paste your number manually instead of tapping once to start a quote chat.",
        recommendedFix: `Link your WhatsApp button directly to https://wa.me/${phoneChannels.whatsappTextNumber.replace(/\D/g, "")}.`,
      });
    }

    const primaryContact = contacts.find((c) => c.isPrimary) ?? contacts[0] ?? null;
    if (!primaryContact) {
      contactDiagnostics.push({
        code: "NO_PUBLIC_EMAIL_FOUND",
        severity: "medium",
        clientTitle: "No public business email address found on site",
        verifiedEvidence: `Scanned ${pages.length} page(s) on ${target.registrableDomain} with no public email address exposed.`,
        businessImpact:
          "Some B2B buyers and procurement teams prefer emailing a direct quote request over web forms.",
        recommendedFix:
          "Publish a verified domain email (e.g., quotes@ or info@) on your Contact page.",
      });
    } else if (!primaryContact.email.endsWith(`@${target.registrableDomain}`)) {
      contactDiagnostics.push({
        code: "PERSONAL_EMAIL_ON_BUSINESS_SITE",
        severity: "medium",
        clientTitle: "Free personal inbox used instead of a branded domain email",
        verifiedEvidence: `Primary public email is ${primaryContact.email} instead of an @${target.registrableDomain} address.`,
        businessImpact:
          "Branded domain email builds stronger trust with local homeowners and commercial clients.",
        recommendedFix: `Set up a branded mailbox on ${target.registrableDomain} with SPF and DMARC.`,
      });
    }

    const emailGateway = detectEmailGateway(options.mxRecords ?? []);

    return buildContactResult(
      "ok",
      {
        contacts,
        phones: Array.from(phonesByDigits.values()),
        whatsappUrl,
        pagesScanned: pages.length,
        decisionMaker,
        emailGateway,
        phoneChannels,
        contactDiagnostics,
      },
      startedAtMs,
    );
  } catch (err) {
    return buildContactResult(
      "error",
      null,
      startedAtMs,
      err instanceof Error ? err.message : String(err),
    );
  }
}

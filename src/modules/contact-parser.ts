/**
 * Edge-safe, zero-Node-fs HTML contact extractor & email syntax/type classifier.
 */
export type ContactEmailType = "named_personal" | "role_inbox" | "generic_info";
export type ContactVerificationStatus =
  | "unverified"
  | "syntax_mx_ok"
  | "verified_deliverable"
  | "catch_all"
  | "risky"
  | "invalid";

export interface DiscoveredContact {
  email: string;
  fullName: string | null;
  firstName: string | null;
  roleTitle: string | null;
  emailType: ContactEmailType;
  verificationStatus: ContactVerificationStatus;
  verificationProvider: string;
  sourceUrl: string;
  isPrimary: boolean;
}

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,14}\b/g;
const ASSET_SUFFIX_RE = /\.(png|jpe?g|webp|gif|svg|css|js|woff2?|ico|mp4|pdf)$/i;
const SYSTEM_EMAIL_LOCAL_RE = /^(noreply|no-reply|donotreply|mailer-daemon|postmaster|bounce|notifications?)$/i;
const SYSTEM_EMAIL_DOMAIN_RE = /(sentry\.io|wixpress\.com|example\.com|test\.com|localhost)$/i;
const ROLE_INBOX_RE = /^(sales|hello|hi|team|support|bookings?|enquiries|inquiries|quotes?|marketing|growth|founder|ceo)$/i;
const GENERIC_INBOX_RE = /^(info|admin|contact|office|mail|reception|general|accounts|billing)$/i;

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
]);

export const EMAIL_SYNTAX_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export function classifyEmailType(email: string): ContactEmailType {
  const local = email.split("@")[0] ?? "";
  if (ROLE_INBOX_RE.test(local)) return "role_inbox";
  if (GENERIC_INBOX_RE.test(local)) return "generic_info";
  return "named_personal";
}

function extractJsonLdContacts(html: string): Map<string, { fullName: string | null; roleTitle: string | null }> {
  const map = new Map<string, { fullName: string | null; roleTitle: string | null }>();
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1] ?? "");
      const visit = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const item of node) visit(item);
          return;
        }
        const rec = node as Record<string, unknown>;
        const email = typeof rec["email"] === "string" ? rec["email"].trim().toLowerCase() : null;
        if (email && EMAIL_SYNTAX_RE.test(email)) {
          const fullName = typeof rec["name"] === "string" ? rec["name"].trim() : null;
          const roleTitle = typeof rec["jobTitle"] === "string" ? rec["jobTitle"].trim() : null;
          map.set(email, { fullName, roleTitle });
        }
        for (const v of Object.values(rec)) {
          if (v && typeof v === "object") visit(v);
        }
      };
      visit(parsed);
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return map;
}

const PRIORITY_RANK: Record<ContactEmailType, number> = {
  named_personal: 0,
  role_inbox: 1,
  generic_info: 2,
};

export function discoverContactsFromHtml(
  html: string,
  sourceUrl: string,
  registrableDomain: string,
): DiscoveredContact[] {
  const jsonLdPeople = extractJsonLdContacts(html);
  const found = new Map<string, DiscoveredContact>();

  const candidates = new Set<string>();
  const mailtoRe = /mailto:([^"'?\s>]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = mailtoRe.exec(html)) !== null) {
    if (m[1]) candidates.add(decodeURIComponent(m[1]).trim().toLowerCase());
  }
  for (const raw of html.match(EMAIL_RE) ?? []) {
    candidates.add(raw.trim().toLowerCase());
  }

  for (const email of candidates) {
    if (!EMAIL_SYNTAX_RE.test(email)) continue;
    if (ASSET_SUFFIX_RE.test(email)) continue;
    const [local = "", domain = ""] = email.split("@");
    if (!local || !domain) continue;
    if (SYSTEM_EMAIL_LOCAL_RE.test(local) || SYSTEM_EMAIL_DOMAIN_RE.test(domain)) continue;

    const ldInfo = jsonLdPeople.get(email);
    const fullName = ldInfo?.fullName ?? null;
    const firstName = fullName ? fullName.split(/\s+/)[0] ?? null : null;
    const roleTitle = ldInfo?.roleTitle ?? null;
    const emailType = classifyEmailType(email);

    const isSameDomain =
      domain === registrableDomain || domain.endsWith(`.${registrableDomain}`);
    if (!isSameDomain && !ldInfo) continue;

    found.set(email, {
      email,
      fullName,
      firstName,
      roleTitle,
      emailType,
      verificationStatus: "unverified",
      verificationProvider: "none",
      sourceUrl,
      isPrimary: false,
    });
  }

  return Array.from(found.values()).sort(
    (a, b) => PRIORITY_RANK[a.emailType] - PRIORITY_RANK[b.emailType],
  );
}

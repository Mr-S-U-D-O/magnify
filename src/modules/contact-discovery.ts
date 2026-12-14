import { fetchWithTimeout } from "../utils/http.js";
import {
  DISPOSABLE_EMAIL_DOMAINS,
  discoverContactsFromHtml,
  EMAIL_SYNTAX_RE,
  type ContactEmailType,
  type ContactVerificationStatus,
  type DiscoveredContact,
} from "./contact-parser.js";

export {
  classifyEmailType,
  discoverContactsFromHtml,
  type ContactEmailType,
  type ContactVerificationStatus,
  type DiscoveredContact,
} from "./contact-parser.js";

export interface EmailVerifierAdapter {
  readonly name: string;
  verify(email: string): Promise<{ status: ContactVerificationStatus; reason?: string }>;
}

const PRIORITY_RANK: Record<ContactEmailType, number> = {
  named_personal: 0,
  role_inbox: 1,
  generic_info: 2,
};

/**
 * Safe $0 verification: RFC syntax + disposable domain filter + Cloudflare DoH MX lookup.
 * Never performs raw port-25 SMTP probing.
 */
export async function verifyEmailSyntaxAndMx(
  rawEmail: string,
): Promise<{ status: ContactVerificationStatus; provider: string; reason?: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_SYNTAX_RE.test(email)) {
    return { status: "invalid", provider: "syntax", reason: "Invalid email syntax" };
  }
  const domain = email.split("@")[1] ?? "";
  if (!domain || DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return { status: "invalid", provider: "disposable_list", reason: "Disposable email domain" };
  }

  try {
    const res = await fetchWithTimeout(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
      { headers: { Accept: "application/dns-json" } },
      6_000,
    );
    if (!res.ok) {
      return { status: "unverified", provider: "dns_doh_mx", reason: `DoH HTTP ${res.status}` };
    }
    const json = (await res.json()) as { Status?: number; Answer?: Array<{ data?: string }> };
    if (json.Status === 3 || !json.Answer || json.Answer.length === 0) {
      return { status: "invalid", provider: "dns_doh_mx", reason: "No MX records found" };
    }
    return { status: "syntax_mx_ok", provider: "dns_doh_mx" };
  } catch {
    return { status: "unverified", provider: "dns_doh_mx", reason: "DoH lookup failed" };
  }
}

export async function discoverAndVerifyContacts(input: {
  domain: string;
  pages: Array<{ url: string; html: string }>;
  verifierAdapter?: EmailVerifierAdapter;
}): Promise<DiscoveredContact[]> {
  const deduped = new Map<string, DiscoveredContact>();
  for (const p of input.pages) {
    for (const c of discoverContactsFromHtml(p.html, p.url, input.domain)) {
      if (!deduped.has(c.email)) deduped.set(c.email, c);
    }
  }

  const ordered = Array.from(deduped.values())
    .sort((a, b) => PRIORITY_RANK[a.emailType] - PRIORITY_RANK[b.emailType])
    .slice(0, 10);

  const mxCache = new Map<
    string,
    { status: ContactVerificationStatus; provider: string }
  >();

  for (const contact of ordered) {
    const domain = contact.email.split("@")[1] ?? "";
    let check = mxCache.get(domain);
    if (!check) {
      const mxRes = await verifyEmailSyntaxAndMx(contact.email);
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

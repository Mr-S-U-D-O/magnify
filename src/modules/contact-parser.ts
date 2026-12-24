import type { SaPhoneChannels } from "../types/audit.js";

/**
 * Edge-safe, zero-Node-fs HTML contact & phone extractor and email syntax/type classifier.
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

export interface ExtractedPhoneInfo {
  phones: string[];
  whatsappUrl: string | null;
}

const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,14}\b/g;
const ASSET_SUFFIX_RE = /\.(png|jpe?g|webp|gif|svg|css|js|woff2?|ico|mp4|pdf)$/i;
const SYSTEM_EMAIL_LOCAL_RE =
  /^(noreply|no-reply|donotreply|mailer-daemon|postmaster|bounce|notifications?|dmarc)$/i;
const SYSTEM_EMAIL_DOMAIN_RE = /(sentry\.io|wixpress\.com|example\.com|test\.com|localhost)$/i;
const DECISION_MAKER_LOCAL_RE = /^(founder|owner|director|ceo|md|partner)$/i;
const OPERATIONAL_INBOX_RE =
  /^(newsletter|webmaster|wordpress|wp|billing|accounts|invoices|careers|jobs|hr|privacy|legal|abuse|security|hostmaster|support|help)$/i;
const ROLE_INBOX_RE =
  /^(sales|hello|hi|team|bookings?|enquiries|inquiries|quotes?|marketing|growth|founder|owner|director|ceo|md|partner)$/i;
const GENERIC_INBOX_RE =
  /^(info|admin|contact|office|mail|reception|general|newsletter|webmaster|wordpress|wp|billing|accounts|invoices|careers|jobs|hr|privacy|legal|abuse|security|hostmaster|support|help)$/i;

const GENERIC_LINK_NAMES = new Set([
  "us",
  "me",
  "team",
  "support",
  "sales",
  "office",
  "admin",
  "info",
  "contact",
  "mail",
  "here",
  "now",
  "today",
  "bookings",
  "booking",
  "quotes",
  "quote",
  "enquiries",
  "inquiries",
  "hello",
  "hi",
  "email",
  "message",
]);

export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
]);

export const EMAIL_SYNTAX_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export function classifyEmailType(email: string): ContactEmailType {
  const local = email.split("@")[0] ?? "";
  if (ROLE_INBOX_RE.test(local)) return "role_inbox";
  if (GENERIC_INBOX_RE.test(local)) return "generic_info";
  return "named_personal";
}

export function getEmailPriorityRank(email: string, emailType?: ContactEmailType): number {
  const local = (email.split("@")[0] ?? "").trim().toLowerCase();
  const type = emailType ?? classifyEmailType(email);
  if (type === "named_personal" || DECISION_MAKER_LOCAL_RE.test(local)) return 0;
  if (OPERATIONAL_INBOX_RE.test(local)) return 3;
  if (type === "role_inbox") return 1;
  return 2;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  commat: "@",
  period: ".",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
};

/**
 * Decodes common HTML named entities (`&commat;`, `&period;`, etc.), decimal numeric
 * entities (`&#64;`, `&#46;`), and hexadecimal numeric entities (`&#x40;`, `&#x2e;`).
 */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      return NAMED_HTML_ENTITIES[name.toLowerCase()] ?? full;
    })
    .replace(/&#(\d+);/g, (full, dec: string) => {
      const code = Number.parseInt(dec, 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return full;
      return String.fromCodePoint(code);
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (full, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return full;
      return String.fromCodePoint(code);
    });
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Normalizes obfuscated email patterns like `sarah [at] acme [dot] co [dot] za`,
 * `sarah(at)acme(dot)com`, or `sarah at acme dot com` into standard `user@domain.tld`.
 */
export function deobfuscateEmailsInText(input: string): string {
  let text = decodeHtmlEntities(input);

  // Fast-path: only run bracket/paren obfuscation regexes when an obfuscated "at" marker exists
  if (/(?:\[|\(|\{)\s*at\s*(?:\]|\)|\})/i.test(text)) {
    text = text.replace(
      /(^|[^a-zA-Z0-9._%+-])([a-zA-Z0-9._%+-]{1,64})\s*(?:\[|\(|\{)\s*at\s*(?:\]|\)|\})\s*([a-zA-Z0-9.-]{1,120}(?:\s*(?:\[|\(|\{)\s*dot\s*(?:\]|\)|\})\s*[a-zA-Z0-9-]{1,63})+)/gi,
      (_full, prefix: string, local: string, rest: string) => {
        const domain = rest.replace(/\s*(?:\[|\(|\{)\s*dot\s*(?:\]|\)|\})\s*/gi, ".");
        return `${prefix}${local}@${domain}`;
      },
    );

    text = text
      .replace(/([a-zA-Z0-9._%+-])\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*([a-zA-Z0-9-])/gi, "$1@$2")
      .replace(/([a-zA-Z0-9-])\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*([a-zA-Z0-9-])/gi, "$1.$2");
  }

  // Word-based obfuscation: `john at acme dot co dot za`
  if (/\bat\b/i.test(text) && /\bdot\b/i.test(text)) {
    text = text.replace(
      /\b([a-zA-Z0-9._%+-]{1,64})\s+at\s+([a-zA-Z0-9-]{1,63}(?:\s+dot\s+[a-zA-Z0-9-]{1,63})+)\b/gi,
      (_full, local: string, rest: string) => {
        const domain = rest.replace(/\s+dot\s+/gi, ".");
        return `${local}@${domain}`;
      },
    );
  }

  return text;
}

function isPersonType(rawType: unknown): boolean {
  if (typeof rawType === "string") return /person/i.test(rawType);
  if (Array.isArray(rawType)) return rawType.some((t) => typeof t === "string" && /person/i.test(t));
  return false;
}

function extractJsonLdContacts(
  html: string,
): Map<string, { fullName: string | null; roleTitle: string | null }> {
  const map = new Map<string, { fullName: string | null; roleTitle: string | null }>();
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1] ?? "");
      const visit = (node: unknown, inPersonContext: boolean) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          for (const item of node) visit(item, inPersonContext);
          return;
        }
        const rec = node as Record<string, unknown>;
        const nodeIsPerson = inPersonContext || isPersonType(rec["@type"]);
        const rawEmail =
          typeof rec["email"] === "string"
            ? decodeHtmlEntities(rec["email"]).replace(/^mailto:/i, "").trim().toLowerCase()
            : null;
        if (rawEmail && EMAIL_SYNTAX_RE.test(rawEmail)) {
          const rawName = typeof rec["name"] === "string" ? decodeHtmlEntities(rec["name"]).trim() : null;
          const fullName = nodeIsPerson && rawName ? rawName : null;
          const roleTitle =
            typeof rec["jobTitle"] === "string"
              ? decodeHtmlEntities(rec["jobTitle"]).trim()
              : typeof rec["contactType"] === "string"
                ? decodeHtmlEntities(rec["contactType"]).trim()
                : null;
          const prev = map.get(rawEmail);
          map.set(rawEmail, {
            fullName: fullName ?? prev?.fullName ?? null,
            roleTitle: roleTitle ?? prev?.roleTitle ?? null,
          });
        }
        for (const [k, v] of Object.entries(rec)) {
          if (v && typeof v === "object") {
            const childPersonContext =
              nodeIsPerson || /^(founder|founders|employee|employees|member|members|author|director)$/i.test(k);
            visit(v, childPersonContext);
          }
        }
      };
      visit(parsed, false);
    } catch {
      // Ignore invalid JSON-LD blocks
    }
  }
  return map;
}

function inferPersonNameFromLinkText(rawLabel: string): string | null {
  const cleaned = decodeHtmlEntities(rawLabel.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length > 60 || cleaned.includes("@")) return null;

  const prefixMatch = cleaned.match(
    /^(?:email|contact|mail|message|reach|talk\s+to|speak\s+to|ask)\s+([A-Za-z][A-Za-z'-]{1,20}(?:\s+[A-Za-z][A-Za-z'-]{1,20}){0,2})$/i,
  );
  if (prefixMatch?.[1]) {
    const candidate = prefixMatch[1].trim();
    const words = candidate.split(/\s+/);
    if (words.every((w) => !GENERIC_LINK_NAMES.has(w.toLowerCase()))) {
      return candidate;
    }
    return null;
  }

  // Direct capitalized 1-3 word person name (e.g., "Sarah Nkosi")
  const words = cleaned.split(/\s+/);
  if (
    words.length >= 2 &&
    words.length <= 3 &&
    words.every((w) => /^[A-Z][a-z'-]{1,20}$/.test(w) && !GENERIC_LINK_NAMES.has(w.toLowerCase()))
  ) {
    return cleaned;
  }

  return null;
}

/**
 * Extracts normalized phone numbers from `tel:` links, `wa.me` / `api.whatsapp.com` URLs,
 * and JSON-LD `"telephone"` properties.
 */
export function extractPhonesFromHtml(html: string): ExtractedPhoneInfo {
  const phonesByDigits = new Map<string, string>();
  let whatsappUrl: string | null = null;

  const recordPhone = (raw: string) => {
    const decoded = decodeHtmlEntities(safeDecodeUri(raw)).trim();
    const cleaned = decoded.replace(/^(?:tel:|whatsapp:)/i, "").replace(/[^\d+\s().-]/g, "").trim();
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) return;
    if (!phonesByDigits.has(digits)) {
      phonesByDigits.set(digits, cleaned);
    }
  };

  // 1. tel: links
  const telRe = /href\s*=\s*["']\s*tel:([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = telRe.exec(html)) !== null) {
    if (m[1]) recordPhone(m[1]);
  }

  // 2. wa.me and api.whatsapp.com links
  const waRe = /https?:\/\/(?:wa\.me\/(\d{7,15})[^\s"'<>]*|api\.whatsapp\.com\/send\?[^\s"'<>]*phone=(\d{7,15})[^\s"'<>]*)/gi;
  while ((m = waRe.exec(html)) !== null) {
    if (!whatsappUrl) whatsappUrl = m[0];
    const digits = m[1] ?? m[2];
    if (digits) recordPhone(`+${digits}`);
  }

  // 3. JSON-LD telephone fields
  const jsonLdTelRe = /"telephone"\s*:\s*"([^"]{7,28})"/gi;
  while ((m = jsonLdTelRe.exec(html)) !== null) {
    if (m[1]) recordPhone(m[1]);
  }

  return {
    phones: Array.from(phonesByDigits.values()),
    whatsappUrl,
  };
}

/**
 * Decodes Cloudflare Email Protection hex strings (`data-cfemail="..."` or `#<hex>`).
 */
export function decodeCfEmail(hex: string): string | null {
  const clean = hex.trim();
  if (!/^[0-9a-fA-F]{6,}$/.test(clean) || clean.length % 2 !== 0) return null;
  const key = Number.parseInt(clean.slice(0, 2), 16);
  if (!Number.isFinite(key)) return null;
  let out = "";
  for (let i = 2; i < clean.length; i += 2) {
    const byte = Number.parseInt(clean.slice(i, i + 2), 16);
    if (!Number.isFinite(byte)) return null;
    out += String.fromCharCode(byte ^ key);
  }
  const trimmed = out.trim().toLowerCase();
  return EMAIL_SYNTAX_RE.test(trimmed) ? trimmed : null;
}

const AGENCY_CREDIT_HTML_RE =
  /(?:designed|developed|powered|built|created|website|seo|hosted|maintained)\s+by\b[^<\n]{0,160}(?:<a[^>]*>[^<]*<\/a>)?[^<\n]{0,80}/gi;

const CONSUMER_ISP_DOMAINS = new Set([
  "gmail.com",
  "mweb.co.za",
  "telkomsa.net",
  "vodamail.co.za",
  "iafrica.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.com",
  "icloud.com",
]);

const THIRD_PARTY_AGENCY_DOMAIN_RE =
  /(?:web|design|digital|studio|media|agency|hosting|dev)/i;

/**
 * Classifies DNS MX records into a human-readable email gateway provider.
 */
export function detectEmailGateway(mxRecords: string[]): string | null {
  if (!Array.isArray(mxRecords) || mxRecords.length === 0) return null;
  const joined = mxRecords.join(" ").toLowerCase();
  if (/mimecast/.test(joined)) return "Mimecast";
  if (/protection\.outlook\.com|mail\.protection\.outlook|office365|outlook\.com/.test(joined)) {
    return "Microsoft 365";
  }
  if (/google\.com|googlemail\.com|aspmx\.l\.google/.test(joined)) return "Google Workspace";
  if (/pphosted\.com|proofpoint/.test(joined)) return "Proofpoint";
  if (/barracudanetworks|barracuda/.test(joined)) return "Barracuda";
  return "cPanel/Custom";
}

/**
 * Normalizes a South African phone number to E.164 `+27XXXXXXXXX`.
 * Returns null for non-SA, malformed, or `086` fax/sharecall numbers.
 */
export function normalizeSaPhoneE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  let national9 = "";
  if (digits.length === 10 && digits.startsWith("0")) {
    national9 = digits.slice(1);
  } else if (digits.length === 11 && digits.startsWith("27")) {
    national9 = digits.slice(2);
  } else {
    return null;
  }
  if (national9.length !== 9) return null;
  if (national9.startsWith("86")) return null;
  const prefix2 = Number.parseInt(national9.slice(0, 2), 10);
  const validSa =
    (prefix2 >= 10 && prefix2 <= 18) ||
    (prefix2 >= 21 && prefix2 <= 28) ||
    (prefix2 >= 31 && prefix2 <= 39) ||
    (prefix2 >= 40 && prefix2 <= 49) ||
    (prefix2 >= 51 && prefix2 <= 58) ||
    (prefix2 >= 60 && prefix2 <= 69) ||
    (prefix2 >= 71 && prefix2 <= 79) ||
    (prefix2 >= 81 && prefix2 <= 84);
  if (!validSa) return null;
  return `+27${national9}`;
}

function isSaMobileE164(e164: string): boolean {
  const p = Number.parseInt(e164.slice(3, 5), 10);
  return (p >= 60 && p <= 69) || (p >= 71 && p <= 79) || (p >= 81 && p <= 84);
}

/**
 * Extracts and classifies South African phone & WhatsApp outreach channels
 * from HTML and/or DOM address/contact text blocks.
 */
export function extractSaPhoneChannels(
  pages: Array<{ html?: string; text?: string }>,
): SaPhoneChannels {
  let whatsappClickableUrl: string | null = null;
  let whatsappTextNumber: string | null = null;
  const mobileSet = new Set<string>();
  const landlineSet = new Set<string>();

  const recordE164 = (e164: string | null) => {
    if (!e164) return;
    if (isSaMobileE164(e164)) mobileSet.add(e164);
    else landlineSet.add(e164);
  };

  for (const pg of pages) {
    const html = pg.html ?? "";
    if (html) {
      const waRe =
        /https?:\/\/(?:wa\.me\/(\d{9,15})[^\s"'<>]*|api\.whatsapp\.com\/send\?[^\s"'<>]*phone=(\d{9,15})[^\s"'<>]*)/gi;
      let wm: RegExpExecArray | null;
      while ((wm = waRe.exec(html)) !== null) {
        const digits = wm[1] ?? wm[2];
        const e164 = digits ? normalizeSaPhoneE164(digits) : null;
        if (e164) {
          if (!whatsappClickableUrl) whatsappClickableUrl = `https://wa.me/${e164.slice(1)}`;
          recordE164(e164);
        } else if (!whatsappClickableUrl) {
          whatsappClickableUrl = wm[0];
        }
      }

      const telRe = /<a\b([^>]*)href\s*=\s*["']\s*tel:([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
      let tm: RegExpExecArray | null;
      while ((tm = telRe.exec(html)) !== null) {
        const ctx = `${tm[1] ?? ""} ${tm[3] ?? ""} ${tm[4] ?? ""}`.toLowerCase();
        if (/\bfax\b/.test(ctx)) continue;
        const e164 = normalizeSaPhoneE164(decodeHtmlEntities(safeDecodeUri(tm[2] ?? "")));
        recordE164(e164);
      }

      const jsonLdTelRe = /"telephone"\s*:\s*"([^"]{7,28})"/gi;
      let jm: RegExpExecArray | null;
      while ((jm = jsonLdTelRe.exec(html)) !== null) {
        if (jm[1]) recordE164(normalizeSaPhoneE164(jm[1]));
      }
    }

    const plainText = (
      pg.text ??
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
    )
      .replace(/\s+/g, " ")
      .trim();

    if (plainText) {
      const waTextRe = /(?:whats\s*app|wa\s*:)\s*[:\-–]?\s*(\+?[\d\s().-]{9,20})/gi;
      let wtm: RegExpExecArray | null;
      while ((wtm = waTextRe.exec(plainText)) !== null) {
        const e164 = wtm[1] ? normalizeSaPhoneE164(wtm[1]) : null;
        if (e164) {
          if (!whatsappTextNumber) whatsappTextNumber = e164;
          recordE164(e164);
        }
      }

      const saPhoneRe = /(?:\+27|0)[\s.-]*(?:\d{2})[\s.-]*\d{3}[\s.-]*\d{4}\b/g;
      let pm: RegExpExecArray | null;
      while ((pm = saPhoneRe.exec(plainText)) !== null) {
        const start = Math.max(0, pm.index - 25);
        const before = plainText.slice(start, pm.index).toLowerCase();
        if (/(?:\bfax\b|\bf\s*:)/.test(before)) continue;
        recordE164(normalizeSaPhoneE164(pm[0]));
      }
    }
  }

  const mobileNumbers = Array.from(mobileSet);
  const landlineNumbers = Array.from(landlineSet);

  let primaryOutreachPhone: string | null = null;
  let primaryOutreachChannel: SaPhoneChannels["primaryOutreachChannel"] = null;

  if (whatsappClickableUrl) {
    const waDigits = whatsappClickableUrl.match(/(\d{9,15})/)?.[1];
    primaryOutreachPhone = waDigits ? normalizeSaPhoneE164(waDigits) ?? `+${waDigits}` : mobileNumbers[0] ?? null;
    primaryOutreachChannel = "whatsapp_clickable";
  } else if (whatsappTextNumber) {
    primaryOutreachPhone = whatsappTextNumber;
    primaryOutreachChannel = "whatsapp_text";
  } else if (mobileNumbers[0]) {
    primaryOutreachPhone = mobileNumbers[0];
    primaryOutreachChannel = "mobile";
  } else if (landlineNumbers[0]) {
    primaryOutreachPhone = landlineNumbers[0];
    primaryOutreachChannel = "landline";
  }

  return {
    whatsappClickableUrl,
    whatsappTextNumber,
    mobileNumbers,
    landlineNumbers,
    primaryOutreachPhone,
    primaryOutreachChannel,
  };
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
  const sanitizedHtml = html.replace(AGENCY_CREDIT_HTML_RE, " ");
  const jsonLdPeople = extractJsonLdContacts(sanitizedHtml);
  const linkNames = new Map<string, string>();
  const found = new Map<string, DiscoveredContact>();
  const candidates = new Set<string>();

  // 0. Decode Cloudflare email protection (`data-cfemail` and `/cdn-cgi/l/email-protection#...`)
  const cfDataRe = /data-cfemail\s*=\s*["']([0-9a-fA-F]{6,})["']/gi;
  let cfm: RegExpExecArray | null;
  while ((cfm = cfDataRe.exec(sanitizedHtml)) !== null) {
    const decoded = cfm[1] ? decodeCfEmail(cfm[1]) : null;
    if (decoded) candidates.add(decoded);
  }
  const cfHrefRe = /\/cdn-cgi\/l\/email-protection#([0-9a-fA-F]{6,})/gi;
  while ((cfm = cfHrefRe.exec(sanitizedHtml)) !== null) {
    const decoded = cfm[1] ? decodeCfEmail(cfm[1]) : null;
    if (decoded) candidates.add(decoded);
  }

  // 1. Extract mailto: links and nearby anchor/aria text
  const mailtoAnchorRe =
    /<a\b([^>]*)href\s*=\s*["']\s*mailto:([^"'>\s]+)[^"']*["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let am: RegExpExecArray | null;
  while ((am = mailtoAnchorRe.exec(sanitizedHtml)) !== null) {
    const rawAddr = am[2] ?? "";
    const email = decodeHtmlEntities(safeDecodeUri(rawAddr)).split("?")[0]?.trim().toLowerCase() ?? "";
    if (!email) continue;
    candidates.add(email);

    const attrs = `${am[1] ?? ""} ${am[3] ?? ""}`;
    const ariaMatch = attrs.match(/(?:aria-label|title)\s*=\s*["']([^"']+)["']/i);
    const inferred =
      inferPersonNameFromLinkText(am[4] ?? "") ??
      (ariaMatch?.[1] ? inferPersonNameFromLinkText(ariaMatch[1]) : null);
    if (inferred && !linkNames.has(email)) {
      linkNames.set(email, inferred);
    }
  }

  const mailtoRe = /mailto:([^"'?\s>]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = mailtoRe.exec(sanitizedHtml)) !== null) {
    if (m[1]) {
      const email = decodeHtmlEntities(safeDecodeUri(m[1])).trim().toLowerCase();
      if (email) candidates.add(email);
    }
  }

  // 2. Decode HTML entities, inline JS string concat, & obfuscated emails
  const jsConcatExpanded = sanitizedHtml.replace(
    /["']([a-zA-Z0-9._%+-]{1,40})["']\s*\+\s*["']@["']\s*\+\s*["']([a-zA-Z0-9.-]{2,80})["']/g,
    "$1@$2",
  );
  const decodedHtml = decodeHtmlEntities(jsConcatExpanded);
  const textOnly = jsConcatExpanded
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const deobfuscatedText = deobfuscateEmailsInText(textOnly);

  for (const sourceStr of [decodedHtml, deobfuscatedText]) {
    for (const raw of sourceStr.match(EMAIL_RE) ?? []) {
      candidates.add(raw.trim().toLowerCase());
    }
  }

  for (const email of jsonLdPeople.keys()) {
    candidates.add(email);
  }

  for (const email of candidates) {
    if (!EMAIL_SYNTAX_RE.test(email)) continue;
    if (ASSET_SUFFIX_RE.test(email)) continue;
    const [local = "", domain = ""] = email.split("@");
    if (!local || !domain) continue;
    if (SYSTEM_EMAIL_LOCAL_RE.test(local) || SYSTEM_EMAIL_DOMAIN_RE.test(domain)) continue;

    const ldInfo = jsonLdPeople.get(email);
    const linkName = linkNames.get(email) ?? null;
    const fullName = ldInfo?.fullName ?? linkName;
    const firstName = fullName ? fullName.split(/\s+/)[0] ?? null : null;
    const roleTitle = ldInfo?.roleTitle ?? null;
    const emailType = classifyEmailType(email);

    const isSameDomain =
      domain === registrableDomain || domain.endsWith(`.${registrableDomain}`);
    const isAllowedConsumer =
      CONSUMER_ISP_DOMAINS.has(domain) && !THIRD_PARTY_AGENCY_DOMAIN_RE.test(domain);
    if (!isSameDomain && !isAllowedConsumer && !ldInfo) continue;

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

  return Array.from(found.values()).sort((a, b) => {
    const aSame =
      a.email.endsWith(`@${registrableDomain}`) || a.email.endsWith(`.${registrableDomain}`);
    const bSame =
      b.email.endsWith(`@${registrableDomain}`) || b.email.endsWith(`.${registrableDomain}`);
    if (aSame !== bSame) return aSame ? -1 : 1;
    return getEmailPriorityRank(a.email, a.emailType) - getEmailPriorityRank(b.email, b.emailType);
  });
}

/**
 * Worker-pure 1-click WhatsApp manual outreach URL & message builder.
 * Zero Node imports, zero automated sending APIs.
 */

export interface WhatsAppOutreachMessageInput {
  firstName?: string | null;
  businessName?: string | null;
  domain: string;
  targetQuery?: string | null;
  topFinding?: string | null;
  operatorName?: string | null;
}

export function normalizeWaDigits(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("0")) {
    return `27${digits.slice(1)}`;
  }
  if (digits.length === 11 && digits.startsWith("27")) {
    return digits;
  }
  if (digits.length >= 9 && digits.length <= 15 && !digits.startsWith("0")) {
    return digits;
  }
  return null;
}

export function buildWhatsAppOutreachMessage(input: WhatsAppOutreachMessageInput): string {
  const greet = input.firstName?.trim()
    ? `Hi ${input.firstName.trim()},`
    : input.businessName?.trim()
      ? `Hi ${input.businessName.trim()} team,`
      : "Hi team,";
  const rawFinding = input.topFinding?.trim() ?? "";
  const safeFinding =
    rawFinding && !/\b(?:dmarc|spf|dkim|dns)\b/i.test(rawFinding)
      ? ` (${rawFinding.slice(0, 90)})`
      : "";
  const searchPart = input.targetQuery?.trim()
    ? `I searched "${input.targetQuery.trim()}" on Google and noticed a couple of quick gaps on ${input.domain}${safeFinding}.`
    : `I ran a quick Google visibility check on ${input.domain} and spotted a couple of quick fixes${safeFinding}.`;
  const sender = input.operatorName?.trim() || "Magnify";
  return `${greet} ${searchPart} I put together a 2-page PDF summary — mind if I send it over? — ${sender}`;
}

export function buildWhatsAppOutreachUrl(
  phoneE164: string | null | undefined,
  input: WhatsAppOutreachMessageInput,
): string | null {
  const digits = normalizeWaDigits(phoneE164);
  if (!digits) return null;
  const msg = buildWhatsAppOutreachMessage(input);
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
}

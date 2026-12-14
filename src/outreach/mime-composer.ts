/**
 * Edge-compatible pure-TypeScript RFC 2822 MIME composer for Gmail Drafts (`users.drafts.create`).
 * Supports plain-text mode (highest deliverability) and minimal HTML + tracking pixel mode,
 * same-thread follow-up headers (`In-Reply-To`, `References`, `threadId`), and RFC 8058 One-Click List-Unsubscribe.
 */

function toBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function encodeRfc2047Subject(subject: string): string {
  if (/^[\x20-\x7E]*$/.test(subject)) return subject;
  return `=?UTF-8?B?${toBase64Utf8(subject)}?=`;
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainTextToMinimalHtml(bodyText: string, trackingPixelUrl?: string): string {
  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((p) => `<div dir="ltr">${escHtml(p).replace(/\n/g, "<br>")}</div>`)
    .join("<div dir=\"ltr\"><br></div>");
  const pixelTag = trackingPixelUrl
    ? `<img src="${escHtml(trackingPixelUrl)}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;" />`
    : "";
  return `${paragraphs}${pixelTag}`;
}

export interface MimeComposeInput {
  outreachEmailId: string;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  unsubscribeUrl: string;
  trackOpens: boolean;
  trackingPixelUrl?: string;
  inReplyToMessageId?: string | null;
  referencesMessageIds?: string[];
  threadId?: string | null;
}

export function composeGmailMimeMessage(input: MimeComposeInput): {
  rawBase64Url: string;
  rfcMessageId: string;
  threadId?: string;
} {
  const senderDomain = input.fromEmail.split("@")[1] ?? "magnify.local";
  const rfcMessageId = `<mag-${input.outreachEmailId}@${senderDomain}>`;
  const cleanFromName = input.fromName.replace(/["\r\n]/g, "").trim();

  const headers: string[] = [
    `From: "${cleanFromName}" <${input.fromEmail}>`,
    `To: <${input.toEmail}>`,
    `Subject: ${encodeRfc2047Subject(input.subject)}`,
    `Message-ID: ${rfcMessageId}`,
    `MIME-Version: 1.0`,
    `List-Unsubscribe: <${input.unsubscribeUrl}>`,
    `List-Unsubscribe-Post: List-Unsubscribe=One-Click`,
  ];

  if (input.inReplyToMessageId) {
    headers.push(`In-Reply-To: ${input.inReplyToMessageId}`);
  }
  if (input.referencesMessageIds && input.referencesMessageIds.length > 0) {
    headers.push(`References: ${input.referencesMessageIds.join(" ")}`);
  }

  let mimeBody: string;
  if (input.trackOpens && input.trackingPixelUrl) {
    const boundary = `mag_alt_${input.outreachEmailId}`;
    const html = plainTextToMinimalHtml(input.bodyText, input.trackingPixelUrl);
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    mimeBody = [
      ...headers,
      "",
      `--${boundary}`,
      `Content-Type: text/plain; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      "",
      toBase64Utf8(input.bodyText),
      "",
      `--${boundary}`,
      `Content-Type: text/html; charset="UTF-8"`,
      `Content-Transfer-Encoding: base64`,
      "",
      toBase64Utf8(html),
      "",
      `--${boundary}--`,
      "",
    ].join("\r\n");
  } else {
    headers.push(`Content-Type: text/plain; charset="UTF-8"`);
    headers.push(`Content-Transfer-Encoding: base64`);
    mimeBody = [...headers, "", toBase64Utf8(input.bodyText), ""].join("\r\n");
  }

  return {
    rawBase64Url: toBase64UrlUtf8(mimeBody),
    rfcMessageId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
  };
}

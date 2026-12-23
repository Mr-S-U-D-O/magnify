/**
 * Edge-compatible pure-TypeScript RFC 2822/2045/2047 MIME composer for Gmail Drafts (`users.drafts.create`).
 * Supports plain-text mode, minimal HTML + tracking pixel mode, PDF attachments (`multipart/mixed`),
 * same-thread follow-up headers (`In-Reply-To`, `References`, `threadId`), and RFC 8058 One-Click List-Unsubscribe.
 */

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB

function sanitizeHeaderValue(raw: string): string {
  // Strip CR, LF, and all ASCII control characters to prevent CRLF header injection
  return raw.replace(/[\r\n\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let bin = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let part = "";
    for (let j = 0; j < slice.length; j++) {
      part += String.fromCharCode(slice[j]!);
    }
    bin += part;
  }
  return btoa(bin);
}

function toBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  return uint8ToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toBase64Utf8(str: string): string {
  return uint8ToBase64(new TextEncoder().encode(str));
}

function wrapBase6476(b64: string): string {
  if (b64.length <= 76) return b64;
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join("\r\n");
}

/**
 * RFC 2047 UTF-8 Base64 encoding, splitting long values into <= 75-char encoded words
 * without splitting multi-byte UTF-8 code points.
 */
function encodeRfc2047Word(raw: string): string {
  const clean = sanitizeHeaderValue(raw);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;

  const encoder = new TextEncoder();
  const words: string[] = [];
  let chunk = "";
  // Prefix "=?UTF-8?B?" (10) + suffix "?=" (2) = 12 chars; 45 raw bytes => 60 base64 chars => 72 total chars <= 75
  for (const ch of clean) {
    const next = chunk + ch;
    if (encoder.encode(next).length > 45 && chunk.length > 0) {
      words.push(`=?UTF-8?B?${toBase64Utf8(chunk)}?=`);
      chunk = ch;
    } else {
      chunk = next;
    }
  }
  if (chunk.length > 0) {
    words.push(`=?UTF-8?B?${toBase64Utf8(chunk)}?=`);
  }
  return words.join("\r\n ");
}

function sanitizeAttachmentFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? raw;
  const clean = sanitizeHeaderValue(base).replace(/["\\;]/g, "");
  return clean || "attachment.pdf";
}

function formatMessageId(raw: string): string {
  const clean = sanitizeHeaderValue(raw).replace(/[<>]/g, "").trim();
  return clean ? `<${clean}>` : "";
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
    .join('<div dir="ltr"><br></div>');
  const pixelTag = trackingPixelUrl
    ? `<img src="${escHtml(sanitizeHeaderValue(trackingPixelUrl))}" width="1" height="1" alt="" style="display:none;width:1px;height:1px;" />`
    : "";
  return `${paragraphs}${pixelTag}`;
}

export interface MimeAttachment {
  filename: string;
  contentType: string;
  data: Uint8Array;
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
  attachments?: MimeAttachment[];
}

function buildTextSection(input: MimeComposeInput, safeId: string): {
  contentTypeHeader: string;
  bodyLines: string[];
} {
  if (input.trackOpens && input.trackingPixelUrl) {
    const altBoundary = `mag_alt_${safeId}`;
    const html = plainTextToMinimalHtml(input.bodyText, input.trackingPixelUrl);
    return {
      contentTypeHeader: `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      bodyLines: [
        `--${altBoundary}`,
        `Content-Type: text/plain; charset="UTF-8"`,
        `Content-Transfer-Encoding: base64`,
        "",
        wrapBase6476(toBase64Utf8(input.bodyText)),
        "",
        `--${altBoundary}`,
        `Content-Type: text/html; charset="UTF-8"`,
        `Content-Transfer-Encoding: base64`,
        "",
        wrapBase6476(toBase64Utf8(html)),
        "",
        `--${altBoundary}--`,
      ],
    };
  }

  return {
    contentTypeHeader: `Content-Type: text/plain; charset="UTF-8"`,
    bodyLines: [wrapBase6476(toBase64Utf8(input.bodyText))],
  };
}

export function composeGmailMimeMessage(input: MimeComposeInput): {
  rawBase64Url: string;
  rfcMessageId: string;
  threadId?: string;
} {
  const safeId = sanitizeHeaderValue(input.outreachEmailId).replace(/[^a-zA-Z0-9_-]/g, "") || "msg";
  const safeFromEmail = sanitizeHeaderValue(input.fromEmail).replace(/[<>]/g, "");
  const safeToEmail = sanitizeHeaderValue(input.toEmail).replace(/[<>]/g, "");
  const safeUnsubUrl = sanitizeHeaderValue(input.unsubscribeUrl).replace(/[<>]/g, "");
  const senderDomain = safeFromEmail.split("@")[1] ?? "magnify.local";
  const rfcMessageId = `<mag-${safeId}@${senderDomain}>`;

  const cleanFromName = sanitizeHeaderValue(input.fromName).replace(/["]/g, "");
  const encodedFromName = /^[\x20-\x7E]*$/.test(cleanFromName)
    ? `"${cleanFromName}"`
    : encodeRfc2047Word(cleanFromName);

  const headers: string[] = [
    `From: ${encodedFromName} <${safeFromEmail}>`,
    `To: <${safeToEmail}>`,
    `Subject: ${encodeRfc2047Word(input.subject)}`,
    `Message-ID: ${rfcMessageId}`,
    `MIME-Version: 1.0`,
    `List-Unsubscribe: <${safeUnsubUrl}>`,
    `List-Unsubscribe-Post: List-Unsubscribe=One-Click`,
  ];

  const safeInReplyTo = input.inReplyToMessageId ? formatMessageId(input.inReplyToMessageId) : "";
  if (safeInReplyTo) {
    headers.push(`In-Reply-To: ${safeInReplyTo}`);
  }

  if (input.referencesMessageIds && input.referencesMessageIds.length > 0) {
    const dedupedRefs = Array.from(
      new Set(input.referencesMessageIds.map(formatMessageId).filter(Boolean)),
    );
    if (dedupedRefs.length > 0) {
      headers.push(`References: ${dedupedRefs.join(" ")}`);
    }
  }

  const attachments = input.attachments ?? [];
  for (const att of attachments) {
    if (att.data.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment "${att.filename}" exceeds max size (${att.data.byteLength} > ${MAX_ATTACHMENT_BYTES} bytes).`,
      );
    }
  }

  const textSection = buildTextSection(input, safeId);
  let mimeBody: string;

  if (attachments.length > 0) {
    const mixBoundary = `mag_mix_${safeId}`;
    headers.push(`Content-Type: multipart/mixed; boundary="${mixBoundary}"`);

    const parts: string[] = [
      ...headers,
      "",
      `--${mixBoundary}`,
      textSection.contentTypeHeader,
      ...(input.trackOpens && input.trackingPixelUrl ? [] : [`Content-Transfer-Encoding: base64`]),
      "",
      ...textSection.bodyLines,
      "",
    ];

    for (const att of attachments) {
      const safeName = sanitizeAttachmentFilename(att.filename);
      const safeType = sanitizeHeaderValue(att.contentType) || "application/pdf";
      const wrappedData = wrapBase6476(uint8ToBase64(att.data));
      parts.push(
        `--${mixBoundary}`,
        `Content-Type: ${safeType}; name="${safeName}"`,
        `Content-Disposition: attachment; filename="${safeName}"`,
        `Content-Transfer-Encoding: base64`,
        "",
        wrappedData,
        "",
      );
    }

    parts.push(`--${mixBoundary}--`, "");
    mimeBody = parts.join("\r\n");
  } else {
    headers.push(textSection.contentTypeHeader);
    if (!(input.trackOpens && input.trackingPixelUrl)) {
      headers.push(`Content-Transfer-Encoding: base64`);
    }
    mimeBody = [...headers, "", ...textSection.bodyLines, ""].join("\r\n");
  }

  return {
    rawBase64Url: toBase64UrlUtf8(mimeBody),
    rfcMessageId,
    ...(input.threadId ? { threadId: sanitizeHeaderValue(input.threadId) } : {}),
  };
}

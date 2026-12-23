/**
 * Worker-pure secret redaction utility (zero `node:*` imports).
 * Scrubs Bearer tokens, API keys, OAuth tokens, query-string `key=...` parameters,
 * and caller-supplied environment secret values from logs and error messages.
 */
export function redactSensitiveText(
  text: string,
  extraSecrets: Array<string | undefined> = [],
): string {
  let scrubbed = text
    .replace(/([?&](?:key|api_key|token|access_token|refresh_token)=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(API-OPR[:=]\s*)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/("(?:access_token|refresh_token|client_secret|apiKey)"\s*:\s*")[^"]*"/gi, '$1[REDACTED]"');

  for (const raw of extraSecrets) {
    const val = raw?.trim().replace(/^["']|["']$/g, "");
    if (val && val.length >= 6 && scrubbed.includes(val)) {
      scrubbed = scrubbed.split(val).join("[REDACTED]");
    }
  }
  return scrubbed;
}

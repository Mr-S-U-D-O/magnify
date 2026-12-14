const SLOP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bdigital presence\b/gi, "online visibility"],
  [/\bdeep dive\b/gi, "full breakdown"],
  [/\bimmediate attention\b/gi, "priority fixes"],
  [/\bactionable insights\b/gi, "concrete steps"],
  [/\bAI-powered\b/gi, "automated"],
  [/\bcutting-edge\b/gi, "modern"],
  [/\bnext-level\b/gi, "stronger"],
  [/\bgame-changing\b/gi, "high-impact"],
  [/\bunlock\b/gi, "capture"],
  [/\belevate\b/gi, "improve"],
  [/\bsupercharge\b/gi, "speed up"],
  [/\brevolutionize\b/gi, "modernize"],
  [/\btransformative\b/gi, "meaningful"],
  [/\bholistic\b/gi, "complete"],
  [/\brobust\b/gi, "reliable"],
  [/\bcomprehensive\b/gi, "complete"],
  [/\bleverage\b/gi, "use"],
  [/\bseamless\b/gi, "smooth"],
  [/\bbolster\b/gi, "strengthen"],
  [/\bsynergy\b/gi, "alignment"],
  [/\bmagic\b/gi, "practical"],
  [/\bdelve\b/gi, "look"],
  [/\btapestry\b/gi, "mix"],
  [/\bbeacon\b/gi, "signal"],
];

const BANNED_SLOP_WORDS: RegExp[] = [
  /\belevate\b/i,
  /\bunlock\b/i,
  /\bsupercharge\b/i,
  /\bseamless\b/i,
  /\bleverage\b/i,
  /\brobust\b/i,
  /\bcomprehensive\b/i,
  /\bbolster\b/i,
  /\btransformative\b/i,
  /\bgame-changing\b/i,
  /\brevolutionize\b/i,
  /\bmagic\b/i,
  /\bdigital presence\b/i,
  /\bimmediate attention\b/i,
  /\bdeep dive\b/i,
  /\bholistic\b/i,
  /\bactionable insights\b/i,
  /\bAI-powered\b/i,
  /\bcutting-edge\b/i,
  /\bnext-level\b/i,
  /\bsynergy\b/i,
  /\bdelve\b/i,
  /\btapestry\b/i,
  /\bbeacon\b/i,
];

export function lintAndCleanClientCopy(
  text: string,
  options: { allowTrailingPeriod: boolean },
): { cleaned: string; slopHits: string[] } {
  let cleaned = text.replace(/\s+/g, " ").trim();
  const slopHits: string[] = [];

  for (const re of BANNED_SLOP_WORDS) {
    const m = cleaned.match(re);
    if (m) slopHits.push(m[0]);
  }

  for (const [re, replacement] of SLOP_REPLACEMENTS) {
    if (re.test(cleaned)) {
      cleaned = cleaned.replace(re, replacement);
    }
  }

  if (options.allowTrailingPeriod) {
    cleaned = cleaned.replace(/!+/g, ".");
  } else {
    cleaned = cleaned.replace(/!+/g, "").replace(/\.+$/, "");
  }

  return { cleaned: cleaned.replace(/\s+/g, " ").trim(), slopHits };
}

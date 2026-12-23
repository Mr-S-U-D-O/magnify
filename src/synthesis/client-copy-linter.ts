const SLOP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bdigital presence\b/gi, "online visibility"],
  [/\bdeep dive\b/gi, "full breakdown"],
  [/\bimmediate attention\b/gi, "priority fixes"],
  [/\bactionable insights\b/gi, "concrete steps"],
  [/\bAI-powered\b/gi, "automated"],
  [/\bcutting-edge\b/gi, "modern"],
  [/\bnext-level\b/gi, "stronger"],
  [/\bgame-changing\b/gi, "high-impact"],
  [/\bunlock(?:s|ed|ing)?\b/gi, "capture"],
  [/\belevat(?:e|es|ed|ing)\b/gi, "improve"],
  [/\bsupercharg(?:e|es|ed|ing)\b/gi, "speed up"],
  [/\brevolutioniz(?:e|es|ed|ing)\b/gi, "modernize"],
  [/\btransformative\b/gi, "meaningful"],
  [/\bholistic\b/gi, "complete"],
  [/\brobust\b/gi, "reliable"],
  [/\bcomprehensive\b/gi, "complete"],
  [/\bleverag(?:e|es|ed|ing)\b/gi, "use"],
  [/\bseamless\b/gi, "smooth"],
  [/\bbolster(?:s|ed|ing)?\b/gi, "strengthen"],
  [/\bsynergy\b/gi, "alignment"],
  [/\bmagic\b/gi, "practical"],
  [/\bdelv(?:e|es|ed|ing)\b/gi, "look"],
  [/\btapestry\b/gi, "mix"],
  [/\bbeacon\b/gi, "signal"],
];

const PROPER_NOUN_GUARD_WORDS = new Set(["magic", "beacon"]);

function isCapitalizedProperNoun(text: string, offset: number, match: string): boolean {
  if (!PROPER_NOUN_GUARD_WORDS.has(match.toLowerCase())) return false;
  if (!/^[A-Z]/.test(match)) return false;
  const before = text.slice(0, offset).trimEnd();
  const after = text.slice(offset + match.length).trimStart();
  const prevCapitalized = /\b[A-Z][a-zA-Z0-9'-]*$/.test(before);
  const nextCapitalized = /^[A-Z][a-zA-Z0-9'-]*/.test(after);
  return prevCapitalized || nextCapitalized;
}

export function lintAndCleanClientCopy(
  text: string,
  options: { allowTrailingPeriod: boolean },
): { cleaned: string; slopHits: string[] } {
  let cleaned = text.replace(/\s+/g, " ").trim();
  const slopHits: string[] = [];

  for (const [re, replacement] of SLOP_REPLACEMENTS) {
    const globalRe = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    cleaned = cleaned.replace(globalRe, (match, offset: number, full: string) => {
      if (isCapitalizedProperNoun(full, offset, match)) {
        return match;
      }
      slopHits.push(match);
      return replacement;
    });
  }

  if (options.allowTrailingPeriod) {
    cleaned = cleaned.replace(/!+/g, ".");
  } else {
    cleaned = cleaned.replace(/!+/g, "").replace(/\.+$/, "");
  }

  return { cleaned: cleaned.replace(/\s+/g, " ").trim(), slopHits };
}

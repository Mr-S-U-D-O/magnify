export function scoreColor(score: number | null): string {
  if (score === null) return "#64748B";
  if (score >= 80) return "#15803D";
  if (score >= 55) return "#B45309";
  return "#B91C1C";
}

export function renderDonutGaugeSvg(score: number, sizePx = 86): string {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;
  const color = scoreColor(clamped);

  return `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 88 88" xmlns="http://www.w3.org/2000/svg" aria-label="Health Score ${clamped}">
  <circle cx="44" cy="44" r="${radius}" fill="none" stroke="#E2E8F0" stroke-width="8" />
  <circle cx="44" cy="44" r="${radius}" fill="none" stroke="${color}" stroke-width="8"
    stroke-linecap="round"
    stroke-dasharray="${circumference.toFixed(2)}"
    stroke-dashoffset="${dashOffset.toFixed(2)}"
    transform="rotate(-90 44 44)" />
  <text x="44" y="42" text-anchor="middle" dominant-baseline="central"
    font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    font-size="21" font-weight="800" fill="#0B1F3A">${clamped}</text>
  <text x="44" y="59" text-anchor="middle"
    font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    font-size="8.5" font-weight="600" fill="#64748B">/ 100</text>
</svg>`;
}

export function renderProgressBarSvg(score: number | null): string {
  const width = 100;
  const fillWidth = score === null ? 0 : Math.max(0, Math.min(100, Math.round(score)));
  const color = scoreColor(score);

  return `<svg width="100%" height="7" viewBox="0 0 ${width} 7" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="${width}" height="7" rx="3.5" fill="#E2E8F0" />
  ${fillWidth > 0 ? `<rect x="0" y="0" width="${fillWidth}" height="7" rx="3.5" fill="${color}" />` : ""}
</svg>`;
}

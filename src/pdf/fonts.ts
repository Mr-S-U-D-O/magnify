/**
 * Deterministic cross-platform PDF font stack & compact overflow-recovery CSS
 * so A4 pagination stays consistent between Windows and Linux (ubuntu-latest).
 */

export function buildEmbeddedPdfFontCss(): string {
  return `
  html, body {
    font-family: "Inter", "Liberation Sans", "DejaVu Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
  }
  code, pre, .mono {
    font-family: "JetBrains Mono", "Liberation Mono", "DejaVu Sans Mono", ui-monospace, monospace;
  }
  /* Pass-2 deterministic overflow recovery injected when Pass-1 detects height overflow */
  body.pdf-compact-recovery {
    font-size: 8.7px !important;
    line-height: 1.32 !important;
  }
  body.pdf-compact-recovery .page {
    padding: 8.5mm 11.5mm !important;
  }
  body.pdf-compact-recovery .page-body {
    gap: 6px !important;
  }
  body.pdf-compact-recovery .card {
    padding: 6px 8px !important;
  }
  body.pdf-compact-recovery img {
    max-height: 185px !important;
  }
  `;
}

# Magnify — Anti-Slop Craft Constitution

> Distilled from `tasteskill 2.5` and *Unslop* by Damir Sokolovsky (`@heydamir`, licensed under CC BY 4.0).  
> Every UI screen, client PDF, and Gemini-compiled sentence in Magnify must follow this constitution.

---

## Magnify's 5-Line Direction

1. **Product:** A local digital visibility research studio that builds visual, evidence-backed 2-page briefs and 8-page growth dossiers for business owners.
2. **Character:** Calm, exact, peer-to-peer. Never generic "sleek / modern / premium" template defaults.
3. **World:** Editorial print studio and diagnostic instrument — crisp paper, deep ink, quiet hairlines, and one signal mark.
4. **Moments:** Every screen and PDF page carries at most one or two rich moments of real proof (an annotated live screenshot of the client's website, a clear comparative chart, or the side-by-side Competitor #1 showdown). Everything around those moments stays quiet.
5. **Signature:** One small consistent detail — a disciplined signal-orange (`#FE8C08`) status dot / priority mark paired with crisp tabular mono telemetry numbers.

---

## The 12 Non-Negotiable Craft Rules (UI & PDFs)

1. **Quiet Chrome, Rich Content:** App surfaces, cards, borders, and backgrounds stay neutral (`#F7F8FA` / `#F8FAFC` canvas, `#FFFFFF` cards, hairline borders at `6–10%` ink opacity). Never spread color gradients, glows, colored shadows, or radial blobs over chrome. Never use violet or lavender anywhere.
2. **One Accent, Used Rarely:** Deep ink (`#03192A`) drives primary structure and buttons; signal orange (`#FE8C08`, or user's saved agency accent) marks only the active selection, key visual callouts, or the single most important figure. Text contrast must reach `>= 4.5:1` (use darkened ink `#B45309` / `#9A4A00` for orange text on white).
3. **4px Spacing Grid & Alignment:** All margins, paddings, gaps, and heights sit on the 4px scale (`8, 12, 16, 20, 24, 32`). Equal items share equal heights and paddings. Icons sit in one aligned column, labels start on one vertical line, numbers right-align in one column with `tabular-nums`. Equal left and right content edges everywhere.
4. **Typography Restraint:** Use weights `400` and `500` (`600` max for rare emphasis — NO `700–900` screaming headings, no italic emphasis, no gradient text). Hierarchy comes from size and color, not heavy bolding.
5. **Sentence Case Everywhere:** Eliminate wide-tracked ALL-CAPS labels (`Health breakdown`, `Executive summary`, `Navigation`). Never apply negative letter-spacing to small text.
6. **Nested Radii & Max Two Boxes Deep:** Outer cards `12–16px`, inner controls `8–10px` (`innerRadius = Math.max(4, outerRadius - padding)`). Not everything is a pill. Never nest cards more than 2 boxes deep.
7. **Zero Emojis & One Line-Icon Set:** Strip every emoji from both UI and PDFs. Use one clean SVG line-icon set at consistent `16px / 18px` with `1.5px` stroke, inheriting secondary/muted text color (use tiny `6px` status dots for semantic color).
8. **Pure Stat Cards & Chart Hierarchy:** Stat cards contain only a label, one clear figure (`tabular-nums`), and what it compares to (`+12 vs rival`, `4.2s slower than Google's 2.5s bar`) — no decorative icons, mini bars, or filler sparklines. Every page/view has one lead chart with muted gridlines, muted mono labels, and one accent series against neutral ramp steps (zero rainbow bars inside one series).
9. **Visual Honesty — Zero Apologetic Captions or Empty Grounds:** Never print filler captions explaining or apologizing for screenshots/diagrams (`"Screenshot of your website above"`). Every visual either renders crisp real data or is cleanly omitted (never leave an empty grey `"Insufficient Data"` box wasting PDF real estate).
10. **Plain, Human, Anti-Slop Copy:**
    - Short, specific sentences in a calm specialist voice addressing the business owner directly (`you` / `your`).
    - Zero exclamation marks (`!`) anywhere in UI or PDFs.
    - No trailing periods on headlines, subheads, labels, buttons, or single-line tags (only multi-sentence paragraphs keep periods).
    - **Banned AI-Slop Vocabulary:** `elevate`, `unlock`, `supercharge`, `seamless`, `leverage`, `robust`, `comprehensive`, `bolster`, `transformative`, `game-changing`, `revolutionize`, `magic`, `digital presence`, `immediate attention`, `deep dive`, `holistic`, `actionable insights`, `AI-powered`, `cutting-edge`, `next-level`, `synergy`, `delve`, `tapestry`, `beacon`.
    - No greetings or filler badges: Never write `"Welcome back!"`, `"PRO"`, `"New"`, `"Beta"`, or generic titles like `"Digital Growth Brief: domain.com"`.
    - Every comparison names its baseline: Never write `"slow"` or `"good"` alone — pair with the real baseline (`"17.2s mobile load vs. Google's 2.5s benchmark"`, `"2 linking sites vs. rival's 38"`).
11. **The Swap-the-Name Template Test:** If you could swap the client's name for another business and a headline, verdict, or bridge sentence would still read the same, rewrite it using specific verified facts for this business.
12. **Purposeful Motion Only (UI):** No `transition: all`, no looping pulse/ping on non-live elements, no bouncy springs, no card tilt or hover scale. Only fast, named transitions (`background-color`, `border-color`, `color`, `transform`, `opacity` at `140ms ease`), honoring `prefers-reduced-motion`.

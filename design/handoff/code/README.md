# tradedeck UI — handoff (Position Stack)

Files
- `tokens.css` — every design value as a CSS custom property (`--color-*`, `--text-*`, `--space-*`, `--radius-*`, `--shadow-*`, `--size-*`, motion, `--z-*`). Mobile type scale is the base; desktop sizes apply at ≥768px.
- `tokens.json` — the same tokens with usage notes, primitives and breakpoints (600 / 768 / 1200).
- `components.css` — components and the fluid app shell. Uses tokens only.
- `fonts.css` + `fonts/` — self-hosted variable fonts (latin + latin-ext subsets), SIL OFL 1.1 licences included.

Load order: `fonts.css`, `tokens.css`, `components.css`.

Fonts (bundled with the app, work offline)
- Space Grotesk, wght 300–700 — UI text. Source: npm `@fontsource-variable/space-grotesk` 5.3.0 (files/), also GitHub floriankarsten/space-grotesk.
- JetBrains Mono, wght 100–800 — every number, symbol and caps label. Source: npm `@fontsource-variable/jetbrains-mono` 5.3.0 (files/), also GitHub JetBrains/JetBrainsMono.
- Alternative: `bun add @fontsource-variable/space-grotesk @fontsource-variable/jetbrains-mono` and import them in `main.tsx`; Vite bundles the woff2 files.

Rules that the CSS cannot enforce
- Show every amount as the exact decimal string delivered. Missing value → "—", never 0.
- Status and side use the SVG icons (the font subsets have no ●○◐✕▲▼).
- Every order action opens the confirmation dialog. On a live account all order actions are disabled with the reason shown.

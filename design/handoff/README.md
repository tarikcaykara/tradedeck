# tradedeck UI — entire project

This project’s pages, files, and uploads as this browser tab had them at export.
Anything left out is listed below.

## Contents

### Directions

- `Main.dc.html` — A · Ledger · 1440
- `A-Ledger-768.dc.html` — A · Ledger · 768
- `A-Ledger-390.dc.html` — A · Ledger · 390
- `A-Ledger-Confirm.dc.html` — A · Ledger · Confirmation
- `B-SplitDesk-1440.dc.html` — B · Split Desk · 1440
- `B-SplitDesk-768.dc.html` — B · Split Desk · 768
- `B-SplitDesk-390.dc.html` — B · Split Desk · 390
- `B-SplitDesk-Confirm.dc.html` — B · Split Desk · Confirmation
- `C-PositionStack-1440.dc.html` — C · Position Stack · 1440
- `C-PositionStack-768.dc.html` — C · Position Stack · 768
- `C-PositionStack-390.dc.html` — C · Position Stack · 390
- `C-PositionStack-Confirm.dc.html` — C · Position Stack · Confirmation

### Position Stack · final

- `PS-1440-Overview.dc.html` — 1440 · Overview
- `PS-1440-NoAccounts.dc.html` — 1440 · No accounts yet
- `PS-1440-States.dc.html` — 1440 · States
- `PS-1440-SpotBuy-Review.dc.html` — 1440 · Spot limit buy · confirm
- `PS-1440-Close50-Review.dc.html` — 1440 · Close 50% · confirm
- `PS-1440-Live-Disabled.dc.html` — 1440 · Live account · actions disabled
- `PS-1440-Rejected.dc.html` — 1440 · Exchange rejected
- `PS-768-Overview.dc.html` — 768 · Overview
- `PS-768-NoAccounts.dc.html` — 768 · No accounts yet
- `PS-768-States.dc.html` — 768 · States
- `PS-768-SpotBuy-Ticket.dc.html` — 768 · Spot limit buy · ticket
- `PS-768-SpotBuy-Review.dc.html` — 768 · Spot limit buy · confirm
- `PS-768-Close50-Review.dc.html` — 768 · Close 50% · confirm
- `PS-768-Live-Disabled.dc.html` — 768 · Live account · actions disabled
- `PS-768-Rejected.dc.html` — 768 · Exchange rejected
- `PS-390-Positions.dc.html` — 390 · Positions (home)
- `PS-390-Accounts.dc.html` — 390 · Accounts
- `PS-390-Orders.dc.html` — 390 · Orders
- `PS-390-Holdings.dc.html` — 390 · Holdings
- `PS-390-NoAccounts.dc.html` — 390 · No accounts yet
- `PS-390-States.dc.html` — 390 · States
- `PS-390-SpotBuy-Ticket.dc.html` — 390 · Spot limit buy · ticket
- `PS-390-SpotBuy-Review.dc.html` — 390 · Spot limit buy · confirm
- `PS-390-Close50-Review.dc.html` — 390 · Close 50% · confirm
- `PS-390-Live-Disabled.dc.html` — 390 · Live account · actions disabled
- `PS-390-Rejected.dc.html` — 390 · Exchange rejected

### System

- `SYS-Colour.dc.html` — Colour tokens
- `SYS-Type.dc.html` — Type and fonts
- `SYS-Space.dc.html` — Spacing, radii, shadows, motion, sizes
- `SYS-Components.dc.html` — Components
- `SYS-Layout.dc.html` — Fluid layout 360 → 1440
- `SYS-Fluid-360.dc.html` — 360 · Positions view
- `SYS-Fluid-600.dc.html` — 600 · Positions view
- `SYS-Fluid-1024.dc.html` — 1024 · Overview, ticket closed

### Other files

- `canvas.json` — the canvas: its pages, where each artboard sits, its notes and shapes
- `assets/` — files uploaded to the design (images, fonts, media)
- `_runtime/` — what runs the pages in a browser; not part of the design

## Uploaded files

Images, fonts and media uploaded to the design are written once each under
`assets/` — 2 in this export — and the exported files refer to them there. A
reference a script puts together while the page runs (for example
`"/_blob/" + id`) is not rewritten and does not load from this folder.

A page in a subfolder may not show an upload that reaches it through a script, a data
file or an imported component, because those files link to `assets/` from a different folder.

## Viewing

To view a page, start a local web server in this folder (for example `python3 -m http.server`), then open an artboard’s `.dc.html` file through it. Opening the file directly may not work, because some browsers block its scripts.

## Left out of this export

The export never includes hidden files (files whose names start with a dot) or
files the editor keeps for its own use.

# SwipeThisCard — logo and small identity

The mark is the app icon, **"The Decision"** (app repo `docs/DECISIONS.md`,
D-154): a blue card in front — the card to use — over an amber card. Every
file here is drawn from the app icon's own measured geometry, so the site, the
tab icon and the app all show the same two cards.

## Files

| File | Use |
|---|---|
| `swipethiscard-lockup-light.svg` | Name + symbol, on light backgrounds |
| `swipethiscard-lockup-dark.svg` | Name + symbol, on dark backgrounds |
| `swipethiscard-symbol.svg` | The two cards alone, no background |
| `swipethiscard-app-icon.svg` | Square, full-bleed ink tile (the app icon as a vector) |
| `/favicon.svg` | Browser tab icon — rounded ink tile |
| `/favicon-32.png` | 32×32 tab icon for browsers without SVG icons |
| `/apple-touch-icon.png` | 180×180, opaque; iOS rounds the corners itself |
| `make-brand.swift` | Regenerates all of the above from one set of numbers |
| `email-symbol.png` | 78×60, shown at 26×20 in the early-access emails (emails can't show SVG); rendered from `swipethiscard-symbol.svg` in headless Chrome, not by `make-brand.swift` |

The name in the lockups is Archivo Bold at −0.03em tracking (the site's nav
type), **converted to shapes**, so it looks the same where the font isn't
loaded (an `<img>`, an email, a slide). Don't retype it in a live font.

## Colours

| Role | Hex |
|---|---|
| Front card (the decision) | `#0072B2` blue |
| Back card | `#E69F00` amber |
| Chips, tile, light-mode name | `#0D1B2A` ink |
| Dark-mode name | `#FFFFFF` |

Both card colours come from the Okabe–Ito colour-blind-safe set, and they're
the **same on light and dark** backgrounds. Only the name changes colour.

**Meaning never rides on colour alone.** The card you use is the one in
**front**, lower-left, and it's the **darker** of the two. Both cues survive
greyscale and every kind of colour blindness. Keep both: never swap the card
order, and never make the two cards the same lightness.

## Clear space and minimum size

- **Clear space:** keep empty space on every side at least as tall as the
  capital **S** in the name (half the lockup's height). For the symbol or
  tile on its own, leave a quarter of its width.
- **Minimum size:** the lockup at **18 px tall** (about 117 px wide) on screen,
  or 6 mm in print. The symbol alone at **16 px wide**. Below 32 px, prefer the
  tile (`favicon.svg`): the ink ground keeps the cards readable on any
  background.

## Don't

- Recolour, stretch, rotate, outline or add a shadow or gradient to the mark.
- Use the older sky-blue (`#56B4E9`) front card. The 2026-11-27 decision
  was one version everywhere, the app icon's.
- Put the lockup on a busy photo; use the tile instead.
- Add an owner name, legal entity or address to the mark.

## Regenerating

No tools to install: Swift ships with Xcode, and Core Text reads the site's own
font file.

```bash
swift brand/make-brand.swift fonts/archivo-latin.woff2 /tmp/stc-brand
```

Copy the outputs back into `brand/` and the repo root. Known drift: the shipped
`AppIcon-1024.png` renders a little brighter (≈ `#0086C0` / `#ECAE00`) than
D-154's recorded colours. These files use the recorded colours. The app icon
is the one to correct.

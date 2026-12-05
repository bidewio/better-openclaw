---
name: better-openclaw
description: Repeatable agent stacks, packed to one standard. The container-yard system for the marketing landing page.
colors:
  steel: "#24495b"
  steel-ridge-hi: "#2a5266"
  steel-ridge-lo: "#1f4150"
  steel-deep: "#173542"
  chalk: "#efebdf"
  chalk-dim: "#d0e0e6"
  paper: "#f4f1e8"
  paper-ink: "#1d2a30"
  paper-dim: "#3f4b51"
  paper-rule: "#d2cdbf"
  signal: "#f08a3c"
  signal-hi: "#f59a52"
  signal-ink: "#1d1408"
  ledger-accent: "#9a4310"
  stamp-ink: "#284f8f"
  door-oxide: "#8e3b2b"
typography:
  display:
    fontFamily: "Big Shoulders Stencil, Arial Narrow, sans-serif"
    fontSize: "clamp(46px, 5.1vw, 80px)"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "0.01em"
  heading:
    fontFamily: "Big Shoulders Stencil, Arial Narrow, sans-serif"
    fontSize: "clamp(36px, 3.6vw, 54px)"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "0.01em"
  label-stencil:
    fontFamily: "Big Shoulders Stencil, Arial Narrow, sans-serif"
    fontSize: "24px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.02em"
  body:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.55
  lede:
    fontFamily: "Barlow, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.55
  code:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  square: "2px"
spacing:
  gutter: "clamp(20px, 8.4vw, 120px)"
  column-gap: "24px"
  section: "clamp(96px, 11vw, 160px)"
components:
  button-primary:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.signal-ink}"
    rounded: "{rounded.square}"
    padding: "0 24px"
    height: "54px"
  button-primary-hover:
    backgroundColor: "{colors.signal-hi}"
  command-plate:
    backgroundColor: "{colors.chalk}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.square}"
    height: "54px"
  sheet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.paper-ink}"
    rounded: "{rounded.square}"
  tab-active:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.signal-ink}"
    height: "56px"
---

# Design System: better-openclaw

Scope: the marketing landing page at `/`, scoped under `.yard` in `src/components/landing/landing.css`. The builder, docs and dashboard keep the app's own theme.

## Overview

A stack is cargo packed to one standard: the same manifest loads the same way in any yard. The page is a container yard. Corrugated steel is the ground, services are painted shipping containers carrying their real ports, and every claim arrives as paperwork clipped to the steel: a manifest, a packing list, an inspection record. One palette serves both themes, because steel and paint don't change with a light or dark preference.

Everything the page states about the product is computed at build time from the same core library the CLI uses (`stack-data.ts`): the containers, ports, memory estimate, compose sha256, file counts, seal numbers and registry totals. Nothing factual is typed by hand.

## Colors

### Primary
- **Signal orange** `#f08a3c`: the primary action ("Open the stack builder"), the active deploy tab, and the repeated middle line of the headline. Nothing else.

### Neutral
- **Steel** `#24495b` with ridges `#2a5266` / `#1f4150`: the ground of every band except the close. **Steel deep** `#173542`: nav, footer, code panels.
- **Chalk** `#efebdf`: text and rules on steel. **Chalk dim** `#d0e0e6`: secondary text on steel, tinted from the steel's hue and held at 7:1 or better.
- **Paper** `#f4f1e8` with **paper ink** `#1d2a30` and **paper dim** `#3f4b51`: the paperwork sheets.

### Tertiary
- **Container paints** (oxide red, slate grey, cobalt, olive, sea green, light grey, orange) appear only on containers. **Door oxide** `#8e3b2b` paints the closing container door. **Stamp ink** `#284f8f` appears only on inspection stamps; **ledger accent** `#9a4310` only marks the better-openclaw column in the manifest.

### Named Rules
- **One orange.** Signal orange marks the action and the repeated line. Numerals, icons and decoration never borrow it.
- **Paint stays on the boxes.** Container colours never become UI colours.

## Typography

Big Shoulders Stencil (variable, optical size on) carries every heading, container name and stamp, always uppercase. That uppercase belongs to the stencil itself; it is never applied to small labels set in Barlow. Barlow carries all reading text. JetBrains Mono is used only for real commands, file names and hashes.

### Hierarchy
- Display (h1): 46 to 80px, line-height 0.92, three sentences, middle one in signal orange.
- Heading (h2): 36 to 54px, always smaller than the h1.
- Stencil label (h3, container names, stamps): 24px.
- Lede 19px, body 18px (17px on phones), code 15px.

## Layout

One container for every band: `width: min(1200px, 100% - 2 * gutter)`, so margins are 120px at 1440 and 20px on a phone. Twelve columns with 24px gutters: the hero splits 7/5, other splits 6/6. Sections size to their content with clamp padding; no section is forced to a fixed height. Splits collapse to one column at 960px.

## Elevation & Depth

Depth comes from layering paper on steel, not from simulated material. Sheets cast one soft shadow (`0 18px 36px -18px rgba(0,0,0,0.55)`) to lift off the steel. Containers, clips, rods and handles are flat paint: no bevels, gradients imitating metal, or embossing.

## Shapes

Square corners throughout (2px). Rules are 2 to 3px solid lines, the weight of stencilled paint. ISO code plates box their check digit.

## Components

### Buttons
- **Primary:** signal fill, signal-ink text, 54px tall, `scale(0.97)` on press, a lighter fill on hover for fine pointers only.
- **Command plate:** a chalk-filled plate with the same mass as the primary, showing the CLI command and a Copy button. The two actions are equal by product decision.

### Cards / Containers
- **Sheets** (manifest, packing list, inspection record): paper with a flat clip bar at the top centre.
- **Containers:** painted boxes with flat corrugation, corner castings, a stencilled name, and a dark label plate holding the port and role. The gateway carries the stack's ISO 6346 code plate.

### Navigation
Sticky steel-deep bar: stencil wordmark, How it works, Checks, Docs, and GitHub with the live star count. There is no duplicate action button.

### Container bay (signature component)
`container-bay.tsx`: the preset's resolved services, stacked bottom-up with the gateway as the base, plus the compose sha256 and a "Stack it again" control. On load, and when Stack it again is pressed, a crane drop plays: each box falls from above, overshoots a hair and settles, bottom row first, 95ms apart. Under reduced motion the boxes fade in instead. It is the page's one authored moment.

### Inspection record
Each check is a ruled row on paper: a seal number cut from the real compose hash, the check's stencil name and text, and a blue "Passed" stamp set 5 degrees off true.

## Do's and Don'ts

### Do:
- Compute every product fact from core at build time.
- Keep signal orange for the action and the repeated line.
- Present checks and lists as paperwork on paper.
- Keep motion to the crane drop and press feedback.

### Don't:
- Fake material in CSS: no gradient metal, bevels, embossing or drop-shadowed hardware.
- Put plates, kickers or labels above headings.
- Add a second style for the primary action.
- Claim identical images or identical ports across machines: the page promises identical configuration.

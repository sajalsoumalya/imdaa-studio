# NetCDF Studio — Design Plan

## Subject & Audience
**Product**: NetCDF Studio — transforms raw IMDAA NetCDF climate archives into analysis-ready CSV for researchers  
**Audience**: Climate scientists, hydrologists, agricultural researchers, drought monitors, crop modelers across 30+ countries  
**Single Job**: Make the complexity of NetCDF → CSV feel effortless and scientifically trustworthy

---

## Token System

### Color Palette (6 named values)
| Token | Hex | Purpose |
|-------|-----|---------|
| `--atmos-deep` | `#0B1D3A` | Deep atmosphere / night sky — primary dark background |
| `--atmos-mid` | `#1E3A5F` | Mid-atmosphere — cards, surfaces |
| `--atmos-surface` | `#F0F4F8` | Clean "paper" surface — light mode base |
| `--pressure-low` | `#00D4AA` | Low pressure / success / life — primary accent (cyan-teal) |
| `--pressure-high` | `#E86C00` | High pressure / warmth / energy — secondary accent (orange) |
| `--front-warm` | `#FFB347` | Warm front / highlight / attention — tertiary accent |
| `--front-cold` | `#5BA4E8` | Cold front / info / structure — quaternary accent |
| `--ink` | `#1A1A2E` | Primary text (dark mode: near-white) |
| `--ink-dim` | `#6B7280` | Secondary text |
| `--gridline` | `#D1D5DB` | Subtle divisions (dark mode: `#374151`) |

**Why these colors**: Atmospheric science has a real visual language — pressure maps (isobars), temperature gradients (warm/cold fronts), satellite imagery. The cyan-teal (`--pressure-low`) represents low pressure systems (cyclonic, life-giving rain). The orange (`--pressure-high`) represents high pressure (anticyclonic, clear skies, heat). This isn't an arbitrary "brand palette" — it's the actual visual vocabulary of the domain.

### Typography
| Role | Face | Weights | Purpose |
|------|------|---------|---------|
| Display | **Space Grotesk** | 700, 500 | Characterful, technical but human — used for hero headline, section titles |
| Body | **DM Sans** | 400, 500, 600 | Clean, highly readable at small sizes — all UI copy, paragraphs |
| Data/Mono | **JetBrains Mono** | 400, 500, 600 | Code, CSV samples, technical specs, numbers in tables |

**Type Scale** (fluid, clamp-based):
- `--text-xs`: `clamp(0.6875rem, 0.65rem + 0.19vw, 0.75rem)` — 11px→12px
- `--text-sm`: `clamp(0.8125rem, 0.75rem + 0.31vw, 0.875rem)` — 13px→14px
- `--text-base`: `clamp(0.9375rem, 0.85rem + 0.44vw, 1rem)` — 15px→16px
- `--text-lg`: `clamp(1.125rem, 1rem + 0.63vw, 1.25rem)` — 18px→20px
- `--text-xl`: `clamp(1.375rem, 1.2rem + 0.88vw, 1.625rem)` — 22px→26px
- `--text-2xl`: `clamp(1.75rem, 1.5rem + 1.25vw, 2.25rem)` — 28px→36px
- `--text-3xl`: `clamp(2.25rem, 1.8rem + 2.25vw, 3.25rem)` — 36px→52px
- `--text-4xl`: `clamp(3rem, 2.3rem + 3.5vw, 4.5rem)` — 48px→72px

**Why Space Grotesk + DM Sans**: Space Grotesk has a technical, almost-monospace quality (descended from Space Mono) but with variable width — it feels like scientific instrumentation. DM Sans is neutral but warm, excellent at small sizes. Together they say "precision instrument" not "generic SaaS."

### Layout Concept
**Core metaphor**: *Isobaric map* — the page is a weather chart. Sections are pressure systems. The hero is a low-pressure center (the transformation engine). Content flows along "fronts" (warm/cold boundaries). Grid lines are subtle isobars.

**ASCII Wireframe (Desktop >1200px)**
```
┌─────────────────────────────────────────────────────────────────┐
│  NAV: [logo] NetCDF Studio  [What][Why][How][Features][Pricing]  │
├─────────────────────────────────────────────────────────────────┤
│  HERO:                                                          │
│  ┌──────────────────────────┐  ┌────────────────────────────┐  │
│  │  TURN CLIMATE ARCHIVES   │  │  ╭─────────────────────╮   │  │
│  │  INTO ANALYSIS-READY CSV │  │  │  WHAT YOU GET       │   │  │
│  │                          │  │  │  ▸ Daily variables  │   │  │
│  │  [Get Started Free]      │  │  │  ▸ CSV that works   │   │  │
│  │                          │  │  │  ▸ Regional subset  │   │  │
│  │  Trusted by researchers  │  │  │  ▸ Reproducible     │   │  │
│  │  in 30+ countries        │  │  ╰─────────────────────╯   │  │
│  └──────────────────────────┘  └────────────────────────────┘  │
├─────────────────────────────────────────────────────────────────┤
│  WHAT IS IMDAA (authority section)                              │
├─────────────────────────────────────────────────────────────────┤
│  WHY: 3-column grid of "pressure systems" (cards)               │
│  [Save Weeks]    [Built for Science]    [Works on Your Terms]   │
│  [CSV Works]     [Reproducible]       [Your Data Control]       │
├─────────────────────────────────────────────────────────────────┤
│  HOW: 3-step horizontal flow (isobars connecting steps)         │
│  01 Upload  →  02 Select  →  03 Download                        │
├─────────────────────────────────────────────────────────────────┤
│  FEATURES: 6 module cards in 2×3 grid (temperature, radiation,  │
│  humidity, wind, rainfall, soil) — each with accent color       │
├─────────────────────────────────────────────────────────────────┤
│  TESTIMONIALS: 3 cards, researcher photos/credentials           │
├─────────────────────────────────────────────────────────────────┤
│  PRICING: 3 tier cards (Free/Pro/Team) with feature matrix      │
├─────────────────────────────────────────────────────────────────┤
│  FAQ: Accordion list                                            │
├─────────────────────────────────────────────────────────────────┤
│  TECH SPECS: Structured lists                                     │
├─────────────────────────────────────────────────────────────────┤
│  INSTALL OFFLINE: Split layout with device detection            │
├─────────────────────────────────────────────────────────────────┤
│  FINAL CTA                                                       │
├─────────────────────────────────────────────────────────────────┤
│  FOOTER                                                           │
└─────────────────────────────────────────────────────────────────┘
```

**Mobile (<768px)**: Single column, hero panel stacks below copy, grids become 1-col, nav collapses to hamburger.

### Signature Element
**The "Pressure Gradient" hero background** — an animated SVG canvas showing subtle, slow-moving isobar lines (contour lines of pressure) that respond to scroll and subtle mouse parallax. It's the visual metaphor for the core transformation: raw atmospheric pressure fields → clean tabular data. The animation is slow, respectful of `prefers-reduced-motion`, and never distracts from content.

**Why this is the one risk**: Most landing pages use gradient blobs, particle systems, or static illustrations. An actual meteorological visualization (simplified isobars) is specific to the domain, beautiful in a quiet way, and reinforces the product's purpose every time someone lands.

---

## Self-Critique Checklist (Pre-Build)

| Question | Answer |
|----------|--------|
| Does this look like the "warm cream + serif + terracotta" default? | No — deep atmospheric blues, cyan-teal/orange pressure accents |
| Does this look like "near-black + acid green" default? | No — light mode is clean paper (`#F0F4F8`), dark mode is deep atmosphere (`#0B1D3A`) |
| Does this look like "broadsheet newspaper" default? | No — asymmetric pressure-map layout, not rigid columns |
| Is the type pairing distinctive? | Yes — Space Grotesk (technical) + DM Sans (human) + JetBrains Mono (data) |
| Does the signature element serve the brief? | Yes — isobars = atmospheric data = the raw material NetCDF Studio processes |
| Is complexity matched to vision? | Yes — maximalist in concept (weather map), minimal in execution (clean typography, restrained motion) |
| Did I remove one accessory? | Yes — no numbered section markers (01/02/03), no decorative badges, no gradient text |

---

## Implementation Notes

1. **CSS Custom Properties**: Define all tokens in `:root` and `:root[data-theme="dark"]`
2. **Fonts**: Load Space Grotesk + DM Sans + JetBrains Mono from Google Fonts
3. **Hero Background**: Inline SVG with `<animate>` elements (no JS required for base animation), enhanced with lightweight IntersectionObserver for scroll parallax
4. **Reduced Motion**: Wrap all animations in `@media (prefers-reduced-motion: no-preference)`
5. **Focus States**: Visible 2px outline in `--pressure-low` on all interactive elements
6. **Contrast**: All text meets WCAG AA (4.5:1) in both themes
7. **No Framework**: Pure CSS + vanilla JS only (existing stack)
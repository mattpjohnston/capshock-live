---
version: alpha
name: CapShock Live
description: A dark instrument for comparing GB wholesale electricity prices with the Ofgem retail rate.
colors:
  base: "#090c11"
  panel: "#121720"
  line: "#323437"
  selected: "#282A2C"
  ink: "#F5F6F7"
  sub: "#B2B7BA"
  muted: "#959B9F"
  primary: "#43E6AC"
  hover: "#79EFC4"
  red: "#FF7575"
  amber: "#FFC263"
  bar: "#99A9B2"
typography:
  price:
    fontFamily: Paper Mono
    fontSize: 4.5rem
    lineHeight: 1.15
    fontWeight: 500
  reading:
    fontFamily: Paper Mono
    fontSize: 0.9375rem
    lineHeight: 1.5
    fontWeight: 500
  micro:
    fontFamily: Paper Mono
    fontSize: 0.75rem
    lineHeight: 1.5
    fontWeight: 400
  caption:
    fontFamily: Paper Mono
    fontSize: 0.8125rem
    lineHeight: 1.5
    fontWeight: 400
  title:
    fontFamily: Instrument Sans
    fontSize: 1.25rem
    lineHeight: 1.25
    fontWeight: 600
  body:
    fontFamily: Instrument Sans
    fontSize: 0.9375rem
    lineHeight: 1.5
    fontWeight: 400
rounded:
  base: 4px
spacing:
  space-01: 2px
  space-02: 4px
  space-03: 8px
  space-04: 12px
  space-05: 16px
  space-06: 24px
  space-07: 32px
  space-08: 40px
  space-09: 48px
  space-10: 64px
components:
  primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.base}"
    rounded: "{rounded.base}"
  primary-hover:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.base}"
  dialog:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.base}"
  source:
    textColor: "{colors.sub}"
  footer:
    textColor: "{colors.muted}"
  reference:
    textColor: "{colors.red}"
  delayed:
    textColor: "{colors.amber}"
  track:
    backgroundColor: "{colors.line}"
  generation-bar:
    backgroundColor: "{colors.bar}"
  switch:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
---

## Overview

CapShock Live compares GB wholesale electricity prices with the January Ofgem retail rate. The retail rate includes network and other costs. The price and its daily trace lead the page. The annual household bill gives context and stays off the price axis.

## Colors

Keep reading surfaces opaque and neutral. Use mint for the below-cap trace and red for the retail reference. Pair an amber exception with words that explain it. Keep the next action distinct from the quieter chart selection.

## Typography

Use Instrument Sans for controls and prose. Set readings in Paper Mono with tabular figures, an unslashed zero and contextual alternates and ligatures off. Reserve space for changing digits. Right-align table values and keep units attached to their measurements.

## Layout

Use the Carbon spacing scale for both internal gaps and margins. Follow the Ant Design grid for aligned regions. Give the price and chart the wider column. Place postcode lookup above the fuel mix and carbon readings in the narrower column. On phones keep the comparison and full chart together before the postcode lookup.

Group the source and sample time with each reading. Give each block one source and age. Show periods for averages and keep exact UTC times available. Keep the last snapshot on screen if a refresh fails and mark it stale.

## Shapes

Use a hairline only where spacing leaves adjacent regions ambiguous. Reserve rounding for controls and dialogs. Keep the chart on the reading surface without a surrounding frame.

## Components

Use Negative price alert waitlist as the only filled primary action on the dashboard. Keep Export and Share card quiet. Let the iframe snippet wrap in full above its preview link.

Connect consecutive half hours with straight segments. Mark every observation with a square, including isolated observations. Leave missing periods blank. Mark a scale break on both axes when the cap sits above the plotted range.

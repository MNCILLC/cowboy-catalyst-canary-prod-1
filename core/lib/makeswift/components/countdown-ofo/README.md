# Countdown OFO

Independent copy of the `base-storefront` countdown. Its `section-countdown-ofo`
Makeswift type, `CountdownOfo` component, file paths, and styling identifiers are
separate so both components can coexist after a future branch merge.

Add **Sections / Countdown OFO** in Makeswift. Set **Title**, **Target date** (`YYYY-MM-DD`),
**Target time** (`HH:MM` or `HH:MM:SS`, 24-hour), and **Style**. Margin,
padding, and width use Makeswift's native responsive style controls. Padding sets
space inside the banner background and border; margin sets space outside it.
Setting padding to 0 removes that inset. Clear the title
to hide the heading. No target date is assumed.

**Style → Modern Digital** supplies a solid blue (`#2563eb`) banner, plain dark navy
(`#0f172a`) number tiles with no background image, and white system sans-serif text
for the numbers, title, and labels. It removes the Old West landscape, texture, and
decorative shadows. No image or external font is needed for these defaults.

**Style → 70s Flip** follows the supplied flip-clock reference: a charcoal banner,
rounded shaded charcoal tiles with a fine center seam in Half mode, tall silver-white
Roboto Condensed numbers, and amber sans-serif unit labels. The backgrounds use CSS
gradients, and the fonts reuse the storefront's existing Roboto Condensed and Inter
fonts. **Flip → Style default** uses Half for this style. Clear the title to reproduce
the reference's timer-only layout; the title remains available like every other control.

Themes only provide visual defaults. Custom images, fonts, colors, sizes, borders,
and all other controls still take precedence and stay selected when switching
themes. Clear an override to reveal the selected theme's default. All flip modes,
Painted effect, transparency, responsive sizing, and timer behavior remain available.
**Old West** remains the default style for new and existing countdowns.

**Show seconds** defaults to on. Turn it off to hide the seconds tile and label,
leaving days, hours, and minutes in a centered three-column row, including on mobile.
The accessible timer description follows the visible units. The deadline and
completion timing stay the same.

Use **Banner border color** and **Banner border thickness** to customize the single
outer border. Thickness defaults to **1px**; set it to **0** to remove the border.
Clear the color to restore the selected style's border: Old West brown (`#81502d`)
or Modern Digital blue (`#1d4ed8`), or 70s Flip charcoal (`#242424`). The decorative
inner borders have been removed. Transparent background continues to hide the border.

Use **Banner corner radius** to round the banner corners in pixels. It defaults
to **0** (square corners). The background, frame, and clipping boundary follow the
chosen radius; number tiles remain square. Clearing the control restores 0.

Use **Banner height** to set a compact banner height in pixels (enter `300`, for example).
This text field accepts an empty value; delete its contents to remove the fixed height.
Previously saved numeric heights still work. The title, square
tiles, labels, and spacing shrink together to fit, including custom font sizes.
Content stays centered and never stretches or enlarges beyond its natural size.
The background fills the chosen height. Width changes and font loading automatically
recalculate the fit. Leave the control empty or clear it to restore automatic height.
Makeswift padding remains inside the banner and is reserved before scaling the
content to fit. Margin remains outside the banner. Very large padding can exceed
a fixed banner height; reduce the padding or increase the height in that case.

**Min Height** and **Aspect Ratio** accept CSS values like the MNCI slideshow.
Use a minimum height such as `300px`, `20rem`, or `40vh`, and an aspect ratio such
as `16 / 9` or `3 / 1`. Both default to empty. Clear **Banner height** to let the
banner height follow its width and aspect ratio. A minimum height can make the
banner taller than the ratio or fixed height would otherwise allow. Content scales
down and stays centered within the resulting banner. With only a minimum height,
the banner can still grow to fit its content. Clearing all three controls restores
automatic content sizing.

Use **Background image** to choose or upload an image for the entire banner. The
image is centered and fits entirely inside the banner without stretching or cropping.
Different image and banner aspect ratios leave empty space around the image.
Leaving the picker empty (the default), or clearing an image,
restores the selected style's background: the Old West sunset and landscape or the
Modern Digital solid blue, or the 70s Flip charcoal gradient. Selecting an image replaces the
sunset, landscape, and texture overlay; the outer border remains. The decorative
star and horizontal accents above the title have been removed.

Enable **Transparent background** to show only the title, number tiles, and
unit labels over the surrounding page. The sunset, landscape, and border are hidden. The option defaults to off, preserving existing countdowns. Native
margin, padding, and width controls still apply; both flip animations and the
countdown’s clipping boundary continue to work. Setup and completion messages remain
available when needed. Transparency takes priority over a selected background image;
turning it off shows the saved image again.

Use **Title color** for the heading and **Label color** for all visible unit labels
(Days, Hours, Minutes, and optionally Seconds). Both default to dark brown in Old West and white in Modern Digital, and work
with either background setting. **Number color** controls all visible number tiles,
including their animated faces, and defaults to cream in Old West or white in Modern Digital. Each color picker
can be cleared independently to use the selected style’s default: dark brown
(`#3c2015`) for the Old West title and labels, cream (`#ffe7a7`) for its numbers,
or white (`#fff`) for all Modern Digital text. 70s Flip uses silver-white (`#e6e6e6`)
for the title and numbers and amber (`#e8ad26`) for labels.
Clearing a color preserves font and size overrides. Existing explicitly selected
colors remain selected until cleared. The number tiles
have square corners in Old West and Modern Digital, rounded corners in 70s Flip,
and a 1:1 aspect ratio at every container size in all flip
modes. Font size changes do not change tile dimensions.
**Title font**, **Label font**, and **Number font** independently select the family,
weight, and style for the heading, all four unit labels, and the numbers. Each picker
is optional and can be cleared independently to use the selected style’s default.
For Old West, that is locally bundled IFC Insane Rodeo Bold; for Modern Digital,
it is system sans-serif. Both use bold weight and normal (non-italic) style.
70s Flip uses Roboto Condensed at weight 600 for numbers, Inter at weight 700 for
the title, and Inter at weight 400 for labels, all in normal style.
Clearing a font does not clear its separate size or color setting.
Existing explicitly selected fonts remain selected until cleared.

**Title font size** and **Label font size** set fixed pixel sizes for the heading and
all four unit labels. Leave either empty to retain its automatic responsive sizing.
Clearing a custom size restores that default.

**Number font size** sets a fixed pixel size for the numbers on every tile, including
animated faces in both modes. Leave it empty to retain automatic responsive sizing
and the smaller sizes used for longer day counts. Clearing a size restores that
automatic sizing.

**Number opacity** ranges from 0–100% and defaults to 100%. It affects only the
number lettering, including animated faces and the Painted effect. Tile backgrounds,
titles, and unit labels retain their opacity. At 0%, the visual numbers are hidden
but the accessible countdown value remains available.

**Effect** applies to the numbers only:

- **None** (default) keeps the existing clean lettering.
- **Painted** adds uneven brush edges and dry-brush streaks through the selected
  number color. The chosen font and size are retained. Texture is aligned across
  the split faces and moves with the complete falling tile in Full mode.

The effect uses a local SVG mask and a per-countdown SVG filter; it makes no external
image requests. It leaves the tile image, title, labels, and timer behavior unchanged.

Use **Tile spacing** to set the gap between tiles in pixels, at every screen width. Set it to **0** for no gap. Leave it
empty or clear it to restore automatic responsive spacing. When a compact banner
height scales the content down, tile spacing scales with it.

Use **Tile background image** to choose or upload one image for all four number
tiles. It is centered and cropped to cover each whole tile without stretching.
Half mode aligns the two cropped halves of the same image; Full mode carries it
with the falling tile. Clear the picker to restore the Old West rustic wood texture
or Modern Digital's plain tiles with no background image, or the 70s Flip charcoal
gradient. Tile
images are independent of the banner image and remain visible in transparent mode.
No flip mode displays hinge accents.

The target is interpreted in **each visitor's local time zone**, so a 9 PM target
ends at 9 PM wherever the visitor is. Visitors in different zones will reach zero
at different instants. Invalid dates and nonexistent local times during the spring
daylight-saving jump show a setup message. A repeated fall-back time uses its first
occurrence, following JavaScript's local Date behavior.

**Flip** controls how changed numbers animate:

- **Style default** (default): uses None for Modern Digital and Half for Old West and 70s Flip.
  Switching styles automatically follows the selected style's default animation.
- **None**: numbers update immediately on a seamless tile without a transition.
  Theme defaults, custom images, fonts, colors, and the separate Painted finish still apply.
- **Half**: the existing split-flap panels fold down across the middle.
- **Full**: each number is displayed on one seamless tile. The previous tile drops
  straight down without rotating or fading, revealing the new value. It remains
  fully opaque until it falls past the countdown’s bottom edge and is clipped.
  There is no center seam or hinge. Only units whose values change animate.

Explicitly saved None, Half, and Full selections remain selected when switching styles.
For an existing countdown with a saved flip mode, select **Style default** to follow
the theme. Countdowns without a saved mode use the selected style's default.
Changing Flip in the editor immediately switches
presentation without restarting the countdown or replaying an old transition.
Reduced-motion preferences disable both animations.

The timer uses
the current wall clock, refreshes when returning to a backgrounded tab, and stops
at zero with “The wait is over!” Past targets also display zero. Reduced-motion
preferences disable flipping. Screen readers can inspect the timer without hearing
an announcement every second; completion is announced separately.

Old West uses sunset ochre, terracotta silhouettes, rustic walnut wood tiles and cream numerals by default. The title, default flip numerals, and unit labels use the locally bundled IFC Insane Rodeo Bold
font supplied from the project owner’s installed fonts (see
`vibes/soul/sections/countdown-ofo/FONT-NOTICE.txt`). No external font request is needed.
Enable **Center tiles vertically** to align the middle of the number tiles with
the middle of the banner. The title stays above the tiles and the labels and status
stay below. Content scales down when needed to fit both sides of the midpoint.
This works with automatic sizing, Banner height, Min Height, and Aspect Ratio, and
updates when the banner width or tile size changes. It defaults to off, preserving
the existing content-group alignment.

**Tile size** sets the tile row's size relative to the banner width, from **10% to
100%**. It defaults to **75%**, preserving the current size. Each banner can have
its own value. For example, use **50%** for smaller tiles and more visible background.
Tiles stay in a single row at every width, with four columns when seconds are shown
and three when hidden. The four-tile row uses the selected percentage of the banner's
content width; the three-tile row uses three quarters of that percentage. Both stay
centered. There is no fixed maximum row width.
Tile widths, default numeral sizes, automatic gaps, and label spacing shrink with
the available width, including on desktop, instead of switching to two rows on mobile.
The registration's style selector is ready for additional appearances.

Verify with `TZ=America/Chicago node --test lib/countdown-ofo.test.mts` from `core/`,
plus formatting, ESLint, and TypeScript checks. Browser checks should cover desktop
and mobile widths, all Flip modes, changing Flip during a transition, native style
controls, changing the target, invalid dates,
expiration, reduced motion, and multiple independent timers.

The Old West number tiles share a locally bundled `rustic-wood.webp` texture generated with
the built-in image-generation tool: dark, weathered walnut with horizontal grain,
subtle knots, and scratches. Half mode aligns the top and bottom halves of the same
texture; Full mode carries the entire texture with the falling tile.

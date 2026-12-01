# Countdown

Add **Sections / Countdown** in Makeswift. Set **Title**, **Target date** (`YYYY-MM-DD`),
**Target time** (`HH:MM` or `HH:MM:SS`, 24-hour), and **Style → Old West**. Margin,
padding, and width use Makeswift's native responsive style controls. Clear the title
to hide the heading. No target date is assumed.

Use **Background image** to choose or upload an image for the entire banner. The
image is centered and covers the banner without stretching; its edges may crop on
narrow screens. Leaving the picker empty (the default), or clearing an image,
restores the existing CSS sunset and landscape. Selecting an image replaces the
sunset, landscape, and texture overlay; the frame and star remain.

Enable **Transparent background** to show only the title, wooden number tiles, and
unit labels over the surrounding page. The sunset, landscape, frame, and decorative
star are hidden. The option defaults to off, preserving existing countdowns. Native
margin, padding, and width controls still apply; both flip animations and the
countdown’s clipping boundary continue to work. Setup and completion messages remain
available when needed. Transparency takes priority over a selected background image;
turning it off shows the saved image again.

Use **Title color** for the heading and **Label color** for all four unit labels
(Days, Hours, Minutes, Seconds). Both default to the existing dark brown and work
with either background setting. **Number color** controls all four number tiles,
including their animated faces, and defaults to the existing cream. The wooden tiles
have square corners in both Half and Full modes, including their animated faces.

The target is interpreted in **each visitor's local time zone**, so a 9 PM target
ends at 9 PM wherever the visitor is. Visitors in different zones will reach zero
at different instants. Invalid dates and nonexistent local times during the spring
daylight-saving jump show a setup message. A repeated fall-back time uses its first
occurrence, following JavaScript's local Date behavior.

**Flip** controls how changed numbers animate:

- **Half** (default): the existing split-flap panels fold down across the middle.
- **Full**: each number is displayed on one seamless tile. The previous tile drops
  straight down without rotating or fading, revealing the new value. It remains
  fully opaque until it falls past the countdown’s bottom edge and is clipped.
  There is no center seam or hinge. Only units whose values change animate.

Existing countdowns default to Half. Changing Flip in the editor immediately switches
presentation without restarting the countdown or replaying an old transition.
Reduced-motion preferences disable both animations.

The timer uses
the current wall clock, refreshes when returning to a backgrounded tab, and stops
at zero with “The wait is over!” Past targets also display zero. Reduced-motion
preferences disable flipping. Screen readers can inspect the timer without hearing
an announcement every second; completion is announced separately.

Old West uses sunset ochre, terracotta silhouettes, rustic walnut wood tiles, brass hinges
in Half mode, and cream numerals. The title, flip numerals, and unit labels use the locally bundled IFC Insane Rodeo Bold
font supplied from the project owner’s installed fonts (see
`vibes/soul/sections/countdown/FONT-NOTICE.txt`). No external font request is needed. The four-unit row becomes a two-by-two grid in containers at or below 400px.
The registration's style selector is ready for additional appearances.

Verify with `TZ=America/Chicago node --test lib/countdown.test.mts` from `core/`,
plus formatting, ESLint, and TypeScript checks. Browser checks should cover desktop
and mobile widths, both Flip modes, changing Flip during a transition, native style
controls, changing the target, invalid dates,
expiration, reduced motion, and multiple independent timers.

The number tiles share a locally bundled `rustic-wood.webp` texture generated with
the built-in image-generation tool: dark, weathered walnut with horizontal grain,
subtle knots, and scratches. Half mode aligns the top and bottom halves of the same
texture; Full mode carries the entire texture with the falling tile.

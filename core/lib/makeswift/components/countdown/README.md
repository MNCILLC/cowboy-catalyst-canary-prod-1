# Countdown

Add **Sections / Countdown** in Makeswift. Set **Title**, **Target date** (`YYYY-MM-DD`),
**Target time** (`HH:MM` or `HH:MM:SS`, 24-hour), and **Style → Old West**. Margin,
padding, and width use Makeswift's native responsive style controls. Clear the title
to hide the heading. No target date is assumed.

The target is interpreted in **each visitor's local time zone**, so a 9 PM target
ends at 9 PM wherever the visitor is. Visitors in different zones will reach zero
at different instants. Invalid dates and nonexistent local times during the spring
daylight-saving jump show a setup message. A repeated fall-back time uses its first
occurrence, following JavaScript's local Date behavior.

Days, hours, minutes, and seconds flip downward when they change. The timer uses
the current wall clock, refreshes when returning to a backgrounded tab, and stops
at zero with “The wait is over!” Past targets also display zero. Reduced-motion
preferences disable flipping. Screen readers can inspect the timer without hearing
an announcement every second; completion is announced separately.

Old West uses sunset ochre, terracotta silhouettes, dark brown split flaps, brass
hinges, and cream numerals. The title, flip numerals, and unit labels use the locally bundled IFC Insane Rodeo Bold
font supplied from the project owner’s installed fonts (see
`vibes/soul/sections/countdown/FONT-NOTICE.txt`). No external font request is needed. The four-unit row becomes a two-by-two grid in containers at or below 400px.
The registration's style selector is ready for additional appearances.

Verify with `TZ=America/Chicago node --test lib/countdown.test.mts` from `core/`,
plus formatting, ESLint, and TypeScript checks. Browser checks should cover desktop
and mobile widths, native style controls, changing the target, invalid dates,
expiration, reduced motion, and multiple independent timers.

# UI-35 — Navigation and accessibility checklist

Engineering prep for `docs/modern-ui-task-list.md` UI-35. Complete cells during QA; do not claim WCAG conformance from this sheet alone.

## Themes (engineering ready)

| Check | How | Result |
|---|---|---|
| Light theme readable | Settings → Preferences → Theme → Light | |
| Dark theme readable (ink on surfaces, no white panels with light ink) | Theme → Dark | |
| High contrast readable; institute accent ignored | Theme → High contrast; confirm accent CSS vars cleared | |
| System follows OS | Theme → System; toggle OS appearance | |
| Institute accent applies in light/dark | Preferences → Institute accent → Save; reload | |
| Accent rejected when weak contrast | ThemeProvider skips low-contrast accents against surface | Automatic in client |

## Navigation

| Check | Viewport | Result |
|---|---|---|
| Expanded sidebar groups / direct links | ≥900px | |
| Collapsed rail + tooltips / flyouts | Collapsed | |
| Flyout Escape returns focus to opener | Desktop | |
| Jump to launcher finds routes | Desktop | |
| Mobile drawer open/close; focus not trapped incorrectly | 360px, 390px | |
| Preference persistence (collapsed nav) across reload | Desktop | |

## Keyboard

| Check | Result |
|---|---|
| Tab order through topbar → nav → main | |
| Dialog focus moves into panel; Escape closes; focus restores | |
| Confirm host (`askConfirm`) Escape cancels | |
| More filters dialog Cancel / Apply reachable by keyboard | |
| No operable controls only available on hover | |

## Layout / zoom

| Check | Result |
|---|---|
| 200% browser text zoom: no clipped primary actions | |
| 360 / 390 / 768 / 1280 CSS px layouts with long names | |
| Empty / error / loading states remain readable | |

## Screen reader (optional pass — document scope)

| Check | Tool | Result |
|---|---|---|
| Page titles / landmarks | | |
| Table captions / status text | | |
| Active nav labels | | |

**Evidence rule:** keep student PII out of shared screenshots. Note date, browser, and OS for each pass.

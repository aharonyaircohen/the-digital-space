# DS-06B / #8 — initial source-level focus and contrast check

Pinned application: `7909bd6a4c9bb4a05b3cea0bac01357ebace2342`, same learner UI as d422. These are sRGB source-color spot checks, not measurements of rendered text, effective focus indicators, or accessibility certification. No account, provider, or browser was used.

| Pair from learner-theme.tsx | Contrast ratio |
| --- | ---: |
| Light body / default | 13.73 |
| Light secondary / default | 5.50 |
| Light focus / paper | 5.11 |
| Light focus / default | 4.89 |
| Dark body / default | 15.67 |
| Dark secondary / paper | 8.63 |
| Dark focus / paper | 9.02 |
| Dark focus / default | 10.68 |

Method: convert 8-bit sRGB channels to linear light (use channel/12.92 when at or below 0.04045, otherwise ((channel+0.055)/1.055)^2.4); use weights .2126/.7152/.0722 and divide (lighter + .05) by (darker + .05). Eight pinned pairs met this narrow check's 4.5:1 text or 3:1 non-text threshold, without rounding before comparison.

## Independent browser handoff (not started)

Use synthetic courses and exact code only. Walk 360 and 1280 CSS-pixel viewports in both light/dark; verify actual tab sequence and ring visibility on login, library cards, course player activation/list/next, document skip and PDF/return. Confirm visible focused UI not clipped by sticky surfaces or covered during scroll, 200% reflow and rendered text/control contrast including hover/selected/disabled alternatives. Record any failure with exact mode, viewport, steps and screenshot. Test control labels and the no-provider-until-action boundary by default. No full WCAG or assistive-technology claim. Keep the work out of the publication demo release.

## Focus path readback

- Portal frame skip link appears on focus; its main landmark is programmatically focusable. Check first Tab, skip activation and following Tab against the live-like local DOM rather than assuming a browser transfers focus to the hash target.
- Mobile disclosure Escape closes native details and focuses summary. Check an open menu with keyboard focus in the final actionable item, then Escape restores to visible summary in both modes.
- Video select and player activation schedule focus on the heading; heading has scroll margin. Check that focus stays visible after a touch selection and keyboard selection while the viewer is partway down the page.
- The video lesson button uses a negative focus outline offset. Check the actual ring against selected and hover surfaces, not just the generic background/paper token values above. Source provides a reason to test; it does not establish a visible failure.

No measured browser behavior from this follow-up; independent storyboard runner uses the shared slot and was not duplicated.

# Problems, risks and follow-ups — backlog

Problems that no open program owns. This is not a program: it has no plan and no progress.

## Open

### BL-P22: the quiz answer options cannot be reached or read from the keyboard

- Status: Open (2026-12-28, found by the independent diff review of TM-U15 PR 1; it existed before TM-U15, which did not change it).
- Problem: a learner who uses a keyboard or a screen reader cannot pick an answer in a lesson quiz. Each option is a clickable `div`: it takes no focus, ignores Enter and Space, and has no role or selected state, so only its color shows which one is chosen.
- Evidence: `app/components/Quiz.tsx` renders the options with `onClick` on a `div` that has no `role`, `tabIndex` or `aria-*` attribute.
- Direction: a task of the [ui-ux](../programs/ui-ux/README.md) program makes the options one radio group (native radios or the equivalent roles and keys) and keeps the current look.
- Exit condition: a learner can choose and send an answer with the keyboard alone, and a screen reader announces each option, the chosen one and the result.

### BL-P21: lesson and course slugs accept any text and break the learner URLs

- Status: Open (2026-12-09, found by Codex in TM-U13 diff round 9; outside TM-U13, which only encodes the slugs in the completion navigations). Lesson slugs fixed on 2026-12-25 (`a70c9e9`); course slugs and the format rule remain.
- Problem: an admin can save a lesson or course slug with `#`, `?`, `/` or spaces. The learner links now encode a stored lesson slug, and the lesson and quiz pages decode the route param (Next 16 passes it percent-encoded) before the lookup, so such a lesson opens. Course slugs still break: the links to `/course` and `/learn` interpolate them raw, and the course page, the /learn layout and pages look up the encoded route param, so a course whose stored slug needs encoding is not found.
- Evidence: `lib/schemas/admin-content-forms.ts` gives the course and lesson `slug` only `requiredText`, and its header comment records that the AF-U5 forms add no slug format the database lacks. In the baseline migration, `lessons.slug` has only `NOT NULL` and `lessons_slug_key UNIQUE`, and `courses.slug` only `NOT NULL`. On 2026-12-09 Main read that hosted course `cpp` stores two lesson slugs with a trailing line break (`cpp-constants-and-expressions` and `assignment-operators-and-comparison-operators-in-cpp`, lessons 4 and 6), so those lessons could not open before the lesson fix. The admin form trims the slug, so saving a lesson again cleans the stored value; the Owner reported saving both on 2026-12-25, and the stored values have not been read again.
- Direction: in a later unit, first an audit of the stored course and lesson slugs (hosted included, read by Main), then a slug format rule (lowercase kebab-case) in the admin schemas and server-side writes, possibly a check constraint after checking the existing rows, and a decision on whether `courses.slug` needs a unique constraint.
- Exit condition: a slug outside the agreed format cannot be saved, and every learner URL built from a stored slug resolves to its page.

## Resolved

One line each: ID, status, one-line outcome. Details stay in Git.

- AW-002 — Moved to [agent-workflow](../programs/agent-workflow/problems.md)
- BL-001 — Done: the docs checker treats a `Moved to` line as a pointer and the moved FEAT entries use the template lines again (PR #8)
- BL-007 — Done: README demo accounts removed and their hosted passwords rotated by the Owner (PR #21)
- BL-009 — Moved to [dependency-maintenance](../programs/dependency-maintenance/problems.md)
- BL-002 — Done: `remotePatterns` dropped `hostname: '**'` and names only the three course image hosts and the hosted Supabase Storage public path (PR #33)
- BL-008 — Done: a course without an image shows the shared `/no-course-image.png` on the home page, hero slider, course page and admin list (PR #33)
- BL-005 — Moved to [app-foundation](../programs/app-foundation/problems.md)
- BL-010 — Done: the quiz compares the selected option and the correct answer case-insensitively; hosted held no row outside `a` to `d` (PR #33)
- BL-P4 — Done: "Thử ngay" opens a lesson example with its exact code in its own language (html, javascript or cpp), other languages get no button, and a crafted link stays text until "Chạy Code"; delivered by dependency-maintenance DM-U4 (PR #49)
- BL-P8 — Done: confirming a payment shows one toast with a description instead of two stacked toasts, asserted by e2e PF9 (PR #55)
- BL-P6 — Done: the activation mail of a course with no lesson links to `/course/<slug>`, and to the home page when the slug is empty, unit-tested; delivered with security-engineering SE-P2 (PR #66)
- BL-P11 — Done: local Auth requires 8-character passwords like hosted (`minimum_password_length = 8`), and `[P13]` proves a 7-character sign-up is refused (PR #60)
- BL-P7 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P9 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P10 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P14 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P15 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P16 — Moved to [security-engineering](../programs/security-engineering/problems.md)
- BL-P19 — Done: fixed by ui-ux UX-U1, `buildDashboardCourses` lists an enrolled course with nothing done at 0% (PR #57)
- BL-P2 — Done: answering the last question of a quiz shows the completion screen; quiz result persistence stays with SE-P18 (PR #73)
- BL-P3 — Done: the avatar menu closes when the user signs out, so it is closed after the next sign-in (PR #73)
- BL-P13 — Done: the admin chapters card names the course chosen in "Chuyển khóa học" and says "Chưa chọn khóa học" before one is chosen (PR #73)
- BL-P17 — Done: a failed load or reload on the transactions page shows an error with "Thử lại", clears the loader and leaves no unhandled rejection (PR #73)
- BL-P18 — Done: the transactions table and both confirm dialogs show the learner's name, email and avatar from the returned `users` relation (PR #73)
- BL-P1 — Done: the five suppressed lint lines are fixed: the images use `next/image` (the QR and the `blob:` preview `unoptimized`, the Header search image with a component-tested fallback) and the review paging reset no longer sets state in the effect (PR #76)
- BL-P5 — Moved to [techstack-migration](../programs/techstack-migration/problems.md)
- BL-P12 — Moved to [techstack-migration](../programs/techstack-migration/problems.md)
- BL-P20 — Moved to [techstack-migration](../programs/techstack-migration/problems.md)

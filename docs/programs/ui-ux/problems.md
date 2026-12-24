# Problems, risks and follow-ups — ui-ux

Charter: [README.md](README.md). Progress: [progress.md](progress.md).

## Open

### UX-P1: admin pages break on tablets and their icon-only actions are small

- Status: Open (2026-11-04, found by the Owner in AF-U5 manual QA; outside AF-U5, which changed only the content forms).
- Problem: at 768px the admin sidebar stays open beside the content, so the course grid gets two narrow columns, card titles truncate and the page header's "Thêm khóa học" button is cut at the edge. The edit and delete actions on the course cards and in the admin tables are bare icons of about 20px, hard to hit on a touch screen and without a visible label.
- Evidence: Owner screenshots on the dev stack, iPad Mini 768×1024 (`/admin/courses`) and iPhone SE 375×667; the layout is `app/admin/layout.tsx` with the sidebar, the cards are in `app/admin/courses/_components/CoursesClient.tsx`.
- Direction: an audit of the admin shell at 375, 768 and desktop (`frontend-design`, Upgrade an existing screen): collapse the sidebar below `lg`, a grid that fits the remaining width, and icon actions with an accessible name and a hit area of at least 40×40px on touch widths (as the AF-U5 dialog close buttons now have).
- Exit condition: the admin pages show no clipped or overflowing content at 768px, and every icon-only action has a name and a touch-size target.

### UX-P2: Course review avatars have an extra gradient

- Status: Deferred (moved from SH-P22 on 2026-11-05, ADR 0007).
- Problem: The avatar in the course review section has a strange extra gradient background.
- Evidence: Legacy P22; severity Low; discovery-era Planned: later; preserved from docs/programs/security-hotfix/problems.md at baseline ddcefd0 (discovery 2026-10-21; later discoveries retain their dates above).
- Direction: Later UI work reviews the extra gradient in the course review avatar.
- Exit condition: The unintended review-avatar gradient is removed and visually checked.

### UX-P3: Notifications lack an explicit per-item read button

- Status: Deferred (moved from SH-P23 on 2026-11-05, ADR 0007).
- Problem: Notifications: there is no mark-as-read button per notification (you must click the notification itself), only a button for all.
- Evidence: Legacy P23; severity Low; discovery-era Planned: later; preserved from docs/programs/security-hotfix/problems.md at baseline ddcefd0 (discovery 2026-10-21; later discoveries retain their dates above).
- Direction: Later work adds an explicit per-notification mark-as-read action alongside the existing interactions.
- Exit condition: Each notification can be explicitly marked as read while existing all/read-on-click actions remain functional.

### UX-P4: Forgot-password form shows the sign-up heading

- Status: Open (2026-11-06, found during SE-U2 dev QA; existing login-card copy outside the recovery-session correction).
- Problem: Selecting "Quên mật khẩu?" displays the recovery-request form under "Tạo tài khoản mới" and "Đăng ký chỉ với 2 bước đơn giản", misleading a user who needs a new recovery link.
- Evidence: Main observed the mismatch at `http://127.0.0.1:3000/login` at mobile, tablet and desktop widths on `45fa3d96`. `app/(main)/login/page.tsx:20` and line 23 select sign-up copy for every view other than `login`, including `forgot`; the file is unchanged by SE-U2.
- Direction: Give the existing `forgot` view its own recovery-request heading and supporting copy without redesigning the login card.
- Exit condition: The forgot-password form has accurate recovery copy, while sign-in and sign-up retain their own headings.

### UX-P5: Password visibility toggle is outside the keyboard order

- Status: Open (2026-11-06, found during SE-U2 local QA; existing Auth control behavior outside the recovery-session correction).
- Problem: The reset form's named "Hiện mật khẩu" button has `tabIndex=-1`, so Tab skips that action. The same opt-out is used by sign-up; the observed reset toggle is only 18 by 18 CSS pixels.
- Evidence: Main's Owner-authorized managed E2E QA on `45fa3d96` recorded the toggle geometry and Tab order at four widths. `app/auth/reset-password/page.tsx:186` already passed `toggleTabIndex={-1}` at the implementation base `d6e8bcd`; `app/(main)/login/_components/SignUpForm.tsx:95` does too. `app/components/AuthFields.tsx:33` applies that value to the button, and the shared file is unchanged by SE-U2.
- Direction: In a bounded Auth accessibility task, make the visibility action keyboard reachable and review its pointer target without changing the password flow.
- Exit condition: Keyboard users can reach and activate the visibility action in reset and sign-up, with visible focus and a checked pointer target.

### UX-P6: A course with no reviews shows a 0.0 rating

- Status: Open (2026-12-09, found by the Owner in TM-U13 manual QA; outside TM-U13, which does not change the course page's reviews).
- Problem: a course with no reviews shows the rating "0.0" and five empty stars, which reads as a poor rating instead of no rating.
- Evidence: `app/(main)/course/[slug]/_components/CourseDetailClient.tsx:156-162` falls back to an `averageRating` of "0.0" when `totalReviews` is 0, and lines 219 and 224 render the number and the stars from it.
- Direction: when there are no reviews, show an empty state such as "Chưa có đánh giá" instead of a number and stars.
- Exit condition: a course with no reviews shows the empty state, and a course with reviews keeps its average and stars.

### UX-P7: Button shapes are inconsistent across the site

- Status: Open (2026-12-09, found by the Owner in TM-U13 manual QA; site-wide, owned by no current unit).
- Problem: buttons of the same role use different shapes: some are pills (`rounded-full`), others lightly rounded (`rounded-md`, `rounded-lg` or `rounded-xl`).
- Evidence: the Owner's observation on the dev stack on 2026-12-09; for example the mobile menu button in `app/components/MobileSidebar.tsx` is `rounded-full` and the lesson completion button in `app/components/CompleteLessonButton.tsx` is `rounded-md`.
- Direction: in a UX audit (`frontend-design`, Upgrade an existing screen), pick one radius per button role, aligned with the shadcn `button` in `components/ui/`.
- Exit condition: buttons of the same role share one shape.

### UX-P8: Header search box overlaps the logo at tablet width

- Status: Open (2026-12-25, found in the TM-U14 manual QA; the layout predates TM-U14).
- Problem: at 768 px the left edge of the search box covers the end of the "DevSpace" logo text on every page with the header.
- Evidence: seen at 768x1024 on the lesson, profile and finish pages. `app/components/Header.tsx` centers the box absolutely with `max-w-md` from the `md` breakpoint, so it reserves no room for the logo.
- Direction: let the search box shrink between the logo and the account menu, or show it from a wider breakpoint.
- Exit condition: the logo and the search box do not overlap at any width from 768 px up.

## Resolved

One line each: ID, status, one-line outcome. Details stay in Git.

# Component tests

Read this when choosing, writing, reviewing or debugging a component test. See the [E2E rule](../SKILL.md#e2e-rule) before moving browser coverage.

- A client component's own logic is tested in jsdom with Testing Library and `user-event`: `__tests__/unit/components/<Component>.test.tsx`, named by actor, condition and outcome, with `setup.ts` there registering `jest-dom` and cleanup. The `.tsx` suffix keeps a file out of the node-only `unit` project. `CourseFormDialog.test.tsx` shows the pattern.
- Only modules outside the component are replaced with `vi.mock`: its data writes (`@/lib/supabase`), `next/navigation`, `sonner`, and `next/image` when needed (never rendering a raw `<img>`, which lint rejects). The schema, React Hook Form, the resolver and the component's own handlers run for real. Hold a save pending with a promise the test resolves, and submit with `requestSubmit`, never a fixed sleep.
- Not covered here: `async` Server Components, layout, size or focus geometry (jsdom has no layout engine), Radix `Select` without polyfills, RLS, a server action's check or a persistence guarantee. Those stay in `rls`, server action rows and `e2e`.
- Follow [Mutation checks](../SKILL.md#verification-stages). For a field error, for example, verify the invalid and corrected states. A replacement for an E2E row still needs a failing mutation.

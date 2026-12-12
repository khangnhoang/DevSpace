# Shadcn primitives and surface colors

Read this before adding, editing or styling shadcn primitives, or changing shared color tokens. Follow the [shared component boundaries](../SKILL.md#classify-the-screen-first).

Adding a primitive: `npx shadcn add <name>`, never `npx shadcn init` (it rewrites `app/globals.css` and `lib/utils.ts` and installs `cn`, `shadcn` and `tw-animate-css`). Then edit the generated file as `button.tsx` and `alert-dialog.tsx` were edited, and no further:

- import `cn` from `@/lib/utils` (the generator writes `from "cn"`); `shadcn add` also installs the `cn` package into `package.json` and the lockfile, so run `npm uninstall cn` and check the `package.json` and `package-lock.json` diff for anything beyond the packages the plan names;
- delete every `dark:` class: the repo has no class-based dark mode, so a `dark:` class would follow the OS scheme;
- animation classes stay those of `tailwindcss-animate` (`animate-in`, `fade-in-0`, `zoom-in-95`); a `tw-animate-css` class does not exist here;
- overlay and content of a dialog sit at `z-80`, above `LessonComments` (`z-70`).

The generated form controls are generic: a form restyles them at the usage site with `className` so that it keeps the look it had (for example `h-auto p-2 rounded-lg border-gray-300 shadow-none` on an `Input`, and `NativeSelect`'s wrapper widened with `[&_[data-slot=native-select-wrapper]]:w-full` on its `Field`). The shadcn colour tokens flip with the OS colour scheme, so a control on an always-dark or always-light surface sets its own background, text and border colours, and its error text a readable colour (`text-red-400` on the dark review surface); `FieldError` defaults to `text-destructive`.

`app/globals.css` holds an add-only block of shadcn colour tokens (`--primary` to `--ring`) mapped to the palette the pages use, and no radius tokens, base layer or `.dark` block: the pages rely on bare `border` and `rounded-*` classes. `--background` and `--foreground` flip with the OS colour scheme while the admin pages are always dark and the learner pages light, so a shadcn component on those screens sets its own surface and text colours (see `ConfirmDialog`) instead of using them.

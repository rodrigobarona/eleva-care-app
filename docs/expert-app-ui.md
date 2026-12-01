# Expert app UI guide

How pages under `app/(private)/` look and behave. The reference is the
Schedule page (`/booking/schedule`): serif teal headings, flat white bordered
panels, settings in a one-third / two-thirds grid, and a round "Save changes"
button that appears only when there's something to save.

Everything below lives in `components/shared/page` (import from
`@/components/shared/page`).

## Page structure

```tsx
<PageContainer>                 // one width rule: max-w-6xl, centred, no extra padding
  <PageHeader title=… description=… actions=… />
  <PageTabs … />                // only if the area has sub-pages
  …content…
</PageContainer>
```

- No `container`, `py-*`, `px-*` or `mt-*` on pages: the private layout pads
  the content area. Use `width="narrow"` (max-w-3xl) for single-column forms
  and onboarding.
- One `PageHeader` per page, always with a description. Titles match the
  sidebar names.
- Headings: `h1` from `PageHeader`, `h2` from `SectionHeading` /
  `SettingsSection`, `h3` from `PanelHeader`. Don't skip levels.

## Content blocks

| Need                     | Use                                                                    | Not                                        |
| ------------------------ | ---------------------------------------------------------------------- | ------------------------------------------ |
| A box or list of rows    | `Panel` (`variant="list"` + `PanelRow`)                                | shadcn `Card` (tinted, shadow)             |
| Settings / form sections | `SettingsStack` of `SettingsSection`                                   | bordered `fieldset`/`legend`, ad-hoc boxes |
| Heading inside a page    | `SectionHeading`                                                       | `text-lg font-bold` etc.                   |
| Sub-pages of an area     | `PageTabs` (links; URL is the state)                                   | pill `Tabs` in client state                |
| Status of something      | `StatusBadge tone=…`                                                   | raw `bg-green-50 text-green-700`           |
| A tip, warning or notice | `Callout tone=…`                                                       | blue/green/amber boxes, `Alert`            |
| Nothing to show          | `EmptyState` (`panel` for an empty page/list, `inline` inside a panel) | gray boxes, bare "No results"              |

Colors: only theme tokens. `eleva-primary`, `eleva-neutral-900/…`,
`eleva-neutral-200` for borders, `eleva-success`, `eleva-warning`,
`eleva-danger` for states. No raw Tailwind palette colors (`gray-*`,
`slate-*`, `blue-*`, `green-*`, `amber-*`, `red-*`, …).

Icons: lucide only, `size-4` (no inline `<svg>`). Inside `Button`, icons are
sized automatically; don't add `mr-2` (Button has `gap-2`).

## Loading, saving, empty, error

- **Page load:** server components, with a `loading.tsx` per area built from
  the skeletons (`PageHeaderSkeleton`, `ListSkeleton`, `SettingsSkeleton`,
  `StatCardsSkeleton`, `BlockSkeleton`). Shapes should match the page.
  Never `return null` or "Loading…" text while loading.
- **Slow parts of a page** (Stripe, external APIs): wrap in `<Suspense>` with a
  skeleton fallback so the rest renders first.
- **Saving a form:** `FloatingSaveButton visible={isDirty} saving={isSubmitting}`.
  No Cancel/Save rows. It warns before closing the tab with unsaved changes.
- **Other actions** (delete, connect, publish): `<Button loading={pending}>`
  with a verb-ing label ("Deleting…"). Use `useTransition` for server actions.
- **Feedback:** sonner `toast.success` / `toast.error`. One toast per action.
- **Empty:** `EmptyState`.
- **Errors:** route errors go to `app/(private)/error.tsx`; a section that can
  fail on its own uses `ErrorState variant="section" onRetry=…`;
  `notFound()` renders `app/(private)/not-found.tsx`.

## Data

- Load data in server components, in parallel (`Promise.all`). No `useEffect`
  fetches on mount for data the server can pass as props.
- Clerk user: `getCachedUserById(userId)` (Redis-cached), not
  `currentUser()` / `clerkClient().users.getUser()` in pages.
- Never write during render (no setup-step marking, inserts or
  `revalidatePath` in a page). Write in server actions and webhooks.
- Use `<Link>` for navigation, `router.refresh()` after a mutation that
  changes server data, never `window.location`.

## Text

All user-facing text in the expert app is translated (en, es, pt, br).
Strings live in `messages/app/<area>/<locale>.json` and are read as
`app.<area>`:

```tsx
const t = useTranslations('app.events');           // client
const t = await getTranslations({ locale, namespace: 'app.events' }); // server
// locale on the server: getPrivateLocale() from '@/lib/i18n/private-locale'
```

Shared words (Save, Cancel, Saving…, Try again, …) are in `app.common`.
`tests/i18n/app-messages.test.ts` fails if a locale is missing a key.
`pt` is European Portuguese, `br` is Brazilian Portuguese. Dates, times and
money use `Intl` with the app locale (`getIntlLocale` in `lib/i18n/utils`),
never a hard-coded `'en-US'`.

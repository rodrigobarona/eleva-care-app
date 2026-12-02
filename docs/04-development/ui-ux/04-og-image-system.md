# Share images and sharing

Every public page on Eleva Care has a branded share card: the image WhatsApp,
LinkedIn, Facebook, X, iMessage, Telegram or Slack show when someone shares the
link. Experts also get a share kit with the same cards as square posts and
stories, ready to download.

## Cards

| Card                | Used by                                         | Shows                                                                                 |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| Expert              | `/<username>`                                   | Photo (face-cropped arch), name, verified mark, headline, categories, Top Expert, session languages, starting price |
| Service             | `/<username>/<event>`                           | Service name, "with <expert>", duration, price, format, and a "ticket" with the expert's photo |
| Service, invitation | `/<username>/<event>?invite=…` (private link)   | Same, with the reserved date and time on the ticket                                     |
| Site page           | `/`, `/about`, `/history`, `/trust/*`, `/legal/*` | Eyebrow, title and subtitle (document title on legal/trust documents), brand photo or leaf mark |

Each card comes in three formats (`?format=`):

- `og` (default): 1200×630 link preview
- `square`: 1080×1080 post (Instagram, Facebook, LinkedIn)
- `story`: 1080×1920 story (Instagram, WhatsApp status); text stays clear of
  the top and bottom 240 px the apps cover

All text is in the card's language (`?locale=en|pt|pt-BR|es`), using the same
translations as the page (`OgImage` messages, expert content translations,
category translations).

## Routes

```
/api/og/expert/<username>?locale=&format=&v=
/api/og/service/<username>/<eventSlug>?locale=&format=&v=&invite=
/api/og/page/<home|about|history|trust|legal>?locale=&format=&doc=
```

Cards are drawn from the database by what they show: the URL never carries
display text, so it can't be used to put arbitrary words on an Eleva-branded
image. Unknown or unpublished experts and inactive services get the home card
(nothing about the person). A service card shows the reserved slot only for a
valid private booking token for that exact service; those responses are
`Cache-Control: private`.

`v` is a hash of everything the card draws (`lib/og/data.ts`). Pages put it in
the image URL, so a new photo, headline or price produces a new URL and social
networks fetch the new image. Cards are cached at the edge for 7 days.

## Code

```
lib/og/brand.tsx      colours, fonts, formats, logo and mark, text fitting
lib/og/templates.tsx  ExpertCard, ServiceCard, PageCard (all three formats)
lib/og/data.ts        what each card shows, from the database, per locale
lib/og/render.tsx     fonts, photo loading/cropping (sharp), JPEG output
lib/og/handler.tsx    query parsing, page cards, error fallback
lib/og/urls.ts        URL builders (client-safe)
app/api/og/**         the three routes
assets/og-fonts/      Lora, DM Sans, IBM Plex Mono (OFL, WOFF)
```

- Rendering uses `next/og` (Satori), then `sharp` converts the PNG to JPEG:
  ~100 KB instead of ~1 MB, which keeps WhatsApp previews working.
- Expert photos are fetched only from Vercel Blob and Clerk, converted with
  sharp (WebP and AVIF work) and cropped around the face
  (`sharp.strategy.attention`). Without a photo, the card shows initials.
- Any rendering error redirects to `/img/eleva-care-share.png`.
- `next.config.ts` traces `assets/og-fonts` and `public/img/*.jpg` into the
  `/api/og` functions, and lists link-preview crawlers in `htmlLimitedBots` so
  they get the tags in `<head>`.

## Metadata

`generatePageMetadata` (`lib/seo/metadata-utils.ts`) sets `og:image`
(JPEG, 1200×630, alt text) and `twitter:image`. Pages pass `ogImage: { path, alt }`
for expert and service cards; any other page gets the site page card matching
its path. Expert pages are `og:type=profile` with first name, last name and
username.

## Sharing UI

- `components/features/share/ShareButton.tsx`: on the expert photo and the
  booking page. Phones open the system share sheet; desktop gets WhatsApp,
  LinkedIn, Facebook, X, email and copy link. It shares the clean page URL
  (never a private booking token) and is hidden on private invitation links.
- `components/features/share/ShareKitDialog.tsx`: the expert's share kit
  (dashboard quick actions for the profile; each active service in Services).
  Pick a language, preview the three formats, download, or copy the link in
  that language.

## Checking a card

```bash
open "http://localhost:3000/api/og/expert/patimota?locale=pt"
open "http://localhost:3000/api/og/service/patimota/chat?locale=es&format=story"
```

After deploying, re-scrape a URL in the
[Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) or the
[LinkedIn Post Inspector](https://www.linkedin.com/post-inspector/) to refresh
their cached preview.

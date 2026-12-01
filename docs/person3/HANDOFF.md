# Person 3: Marketplace, search, filters, and shared CSS

Branch: `marketplace-search-filters/obaloluwa-arulogun`, based on `foundation/accounts-database` at `0c7cbfa`.

## User stories

1. As a verified Morgan student, I can browse the newest listings as cards with a photo, price or type, category, condition, term, and pickup area.
2. As a buyer, I can search by keyword and filter by category, term (fall, spring, summer), and listing type (sale, trade, free), and combine them.
3. As a student who needs free items, I can open a dedicated **Free & Donate** view that only shows free listings, even after I clear my other filters.
4. As a seller, I can open **My listings** to see only the listings my account posted.
5. As any user, I can open a card to reach its detail page at `/item.html?id=ID`.
6. As a keyboard or phone user, I can do all of the above without a mouse and without the page scrolling sideways.

## Files

| File | Purpose |
| --- | --- |
| `server/listing-reads.mjs` | `GET /api/listings` feature: validates filters, runs parameterized SQL, and serializes public fields. It also exports `serializeListing` and `listingColumns` for reuse. |
| `public/marketplace.html` | Marketplace page (Browse, Free & Donate, and My listings views via `?view=`) |
| `public/marketplace.js` | Feed loading, filters, URL state, cards, and the loading, empty, no-results, and error/retry states |
| `public/marketplace-state.mjs` | Pure helpers (URL to state, API query, clear rules, formatting), unit-tested in Node |
| `public/labels.mjs` | Human-readable labels for the catalog IDs (shared) |
| `public/nav.mjs` | Shared signed-in navigation with `mountNav(activeKey)` and an `icon()` helper |
| `public/styles.css` | Shared design system: shell, nav, buttons, inputs, chips, tags, badges, cards, and states |
| `test/listing-reads.test.mjs` | 10 HTTP-level discovery tests |
| `test/marketplace-state.test.mjs` | 6 client state and formatting tests |
| `docs/person3/screenshots/*.jpg` | Numbered screenshots from the local run |

Small edits to Person 1's files:
- `server.mjs`: added my six static assets to the asset map, imported `listingReads`, and registered it with `features: [listingReads]`.
- `public/index.html` and `public/sign-in.js`: after verification, a "Browse the marketplace →" link appears.

## API behaviour (`GET /api/listings`)

- Requires a verified session. Without one, the foundation returns 401 before the feature runs.
- `q`: trimmed, at most 100 characters, and split into up to 6 words. Every word must appear in the title or description, case-insensitively. `%`, `_`, and `\` match literally.
- `category`, `term`, and `type` must be catalog IDs. Empty means no filter. Anything else returns `400 {error}`.
- `mine=1` adds `seller_id = <session user id>`. Any other non-empty `mine` value returns 400.
- Results are sorted `created_at DESC, id DESC` (stable) and capped at **60** (`feedLimit`).
- Response is `{listings:[{id,title,description,category,condition,term,type,priceCents,tradeTerms,pickupArea,photoUrl,createdAt}]}`. It never includes `seller_id`, an email, or photo bytes. `photoUrl` is `/api/listings/:id/photo`. `createdAt` is an ISO 8601 string.

## Integration notes for teammates

- **Everyone:** to add your feature, append it to `features: [listingReads, ...]` in `server.mjs` and add your page files to the `assets` map. Expect a small merge conflict on that line.
- **Person 5 (detail page):** cards link to `/item.html?id=ID`. Card images request `/api/listings/:id/photo` and show a placeholder icon until that route exists. To keep the JSON shape identical, consider `import { serializeListing, listingColumns } from './listing-reads.mjs'` in your `GET /api/listings/:id`.
- **Person 2 (seller form):** the nav and empty states link to **`/sell.html`**. Please use that filename, or tell me the real one and I'll update `navLinks` in `public/nav.mjs`.
- **All pages:** link `/styles.css`, add `<header class="site-header" id="site-header"></header>` inside `<div class="app-shell">`, and call `mountNav('sell')` (or `'browse'`, `'free'`, `'mine'`). Use `labels.mjs` for display names. Reusable classes are listed at the top of `styles.css`.
- **Team decision needed:** the shared contract doesn't specify the `createdAt` format. I used an ISO 8601 string. Please confirm or change it before Person 5 serializes the detail view.

## Test evidence

Command (Node v24.23.0, Windows 11):

```
npm test
```

Actual result on 2026-11-30: `tests 19, pass 19, fail 0`. That is 3 existing foundation tests plus 16 new Person 3 tests:

- listing reads require a verified session
- feed returns public fields only, newest first with a stable tie-break
- each term filters to that term only (fall, spring, summer)
- keyword, category, term, and type combine with AND
- Free/Donate isolation returns only free listings
- mine=1 is scoped to the session account
- invalid filters are rejected with 400 and JSON errors
- search input is bound, not interpolated: SQL text and LIKE wildcards match literally
- feed is bounded and a newly added listing appears first
- marketplace page, script, and shared styles are served (and the script has no HTML-string sinks)
- Free/Donate view always requests type=free, even after clearing filters
- browse view clears every filter, including type
- only My Listings sends mine=1
- unknown URL values are dropped instead of being sent to the API
- every catalog ID has a human-readable label
- display helpers format prices, dates, and detail links

## Manual test steps (run locally on 2026-11-30, Chromium in the Claude desktop browser pane)

Setup: `cp .env.example .env`, `node --env-file=.env server/seed.mjs`, `node --env-file=.env server.mjs`, then open http://127.0.0.1:3000.

1. Sign in with a synthetic address (`test-buyer@morgan.edu`) using the code printed in the server console. **Result:** "Browse the marketplace →" appears.
2. Open the marketplace. **Result:** 3 seeded listings, newest first, with Free, Trade, and $45.00 badges and Legacy Hall pickup. Screenshot `01-browse-desktop.jpg`.
3. Search "calculator", then choose Trade, Electronics, and Spring. **Result:** 1 listing (Graphing calculator), the URL updates, and Clear filters appears. Screenshot `02-combined-filters.jpg`.
4. Search "zzzz" with term Fall. **Result:** the "No listings match" state with a Clear filters button. Screenshot `03-no-results.jpg`.
5. Click **Free & Donate**. **Result:** only "Notebook bundle" shows and the type switch is hidden. Opening `?view=free&category=electronics&term=spring&type=sale` and clicking Clear filters went to `?view=free`, still free-only, with focus moved to search. Screenshot `04-free-donate.jpg`.
6. Click **My listings**. **Result:** the request is `/api/listings?mine=1`, and the network log showed no other request carrying `mine`. The test account owns nothing, so the empty state links to Sell. Screenshot `05-my-listings-empty.jpg`.
7. Simulate a network failure (fetch overridden in DevTools) and change the term. **Result:** "Listings did not load" with `role="alert"` and a Try again button. Clicking Try again recovered. Screenshot `06-error-retry.jpg`.
8. Keyboard only: Tab goes to the skip link, then brand, nav, sign out, and the type radios (arrow keys switch type), then the search box. Typing and pressing Enter filtered. **Result:** works with a visible orange focus ring.
9. Resize to 375×812 (phone). **Result:** no horizontal page scroll (scrollWidth 375). Cards are full width, and the nav and category chips swipe sideways. An overflow bug found here was fixed and rechecked. Screenshot `07-mobile-browse.jpg`.
10. Card link check. **Result:** the "Mini fridge" title links to `/item.html?id=1`, matching its database ID.

## Not verified yet (depends on teammates)

- A listing created through **Person 2's seller form** appearing in the feed. The form doesn't exist on this branch yet. The automated test inserts directly into SQLite instead.
- Clicking a card and seeing the **matching detail page**. `item.html` (Person 5) doesn't exist yet. Only the link and ID were verified.
- Real listing photos. The photo route (Person 5) returns 404 for now, so cards show a placeholder icon.
- Firefox and Safari, and screen readers (NVDA/VoiceOver), were not tested. Only Chromium keyboard testing was done.
- Hosted deployment.

## Trello

I did not have access to the team board, so nothing was posted. Suggested card updates, using only the results above: "Marketplace feed + filters: done on `marketplace-search-filters/obaloluwa-arulogun`, 19/19 tests passing, screenshots 01–07. Blocked on `/sell.html` (Person 2) and `/item.html` + photo route (Person 5) for end-to-end check." Fill in owners and deadlines from the board itself.

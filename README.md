# Bear Marketplace

COSC 458 marketplace for verified Morgan State email users. The application uses Node.js 24, PostgreSQL or SQLite, HTML, CSS, and JavaScript.

## Run locally

Requires Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
node --env-file=.env server/seed.mjs
node --env-file=.env server.mjs
```

The optional seed loads 25 fictional listings and bundled demo photos into the configured development database. Use a fresh local database for repeatable demos. Seeding is disabled in production. Open http://127.0.0.1:3000 and request a code for a synthetic `@morgan.edu` address. With `LOCAL_EMAIL_CODES=1` on loopback in development, read the code from the server terminal and enter it on the sign-in page. Never use terminal code delivery on a shared or hosted instance.

## Use the marketplace

1. **Browse** shows the newest listings. Enter keywords and combine category, semester, and listing type filters. **Free & Donate** is a listing-type filter inside Browse. **My Listings** shows items owned by your account.
2. Open a listing title to view its photo, description, price or trade terms, condition, category, semester, pickup area, seller display name, and posting date. **Message seller** starts or reopens a private conversation. Messages are visible only to the buyer and seller.
3. From **My Listings**, choose **Create listing** to create a sale, trade, or free listing. Sale requires a price and trade requires trade terms. Choose one JPEG, PNG, or WebP photo up to 10 MiB. The browser resizes and compresses large photos before uploading. **Donate an item** opens this form with Free selected.
4. Use **Edit listing** from your own item or open the seller dashboard. Saving an edit retains the photo unless you choose a replacement. Delete from the dashboard. Existing conversation messages remain accessible after the listing is deleted.
5. Use **Messages** to reopen threads and reply. The inbox refreshes every five seconds while visible.

## AI Listing Assistant

For a local demo, add `AI_MOCK=1` to `.env` and restart. For provider-backed suggestions, set `OPENAI_API_KEY` on the server. The model defaults to `gpt-4o-mini`; `OPENAI_MODEL` can override it with a Chat Completions model that supports Structured Outputs. Store the key in server configuration. Production ignores mock mode.

Enter a draft title and item notes, and optionally select a category and condition. Choose **Get listing suggestions**, review the preview and recommendations, then choose **Apply Suggestions** or **Discard**. Applying modifies the draft fields only. Review the facts before saving. When the AI provider is unavailable, the form labels its rule-based fallback as basic suggestions. Manual listing creation stays available.

Provider requests include only title, up to 1,500 characters of notes, category, and condition. Common email and phone-like patterns are redacted. Keep personal information out of notes because pattern matching cannot detect every form of personal information.

## Configuration and deployment

| Variable | Purpose |
| --- | --- |
| `HOST`, `PORT` | Listen address and port. Defaults to loopback and port 3000. |
| `DATABASE_URL` | Server-only Supabase PostgreSQL URL. |
| `DB_PATH` | SQLite database path. Defaults to `data/bear.sqlite`. |
| `NODE_ENV` | Set to `production` for secure session cookies and to disable development email codes, mock AI, and seeding. |
| `LOCAL_EMAIL_CODES` | Enables console delivery on loopback in development when set to `1`. |
| `AUTH_SECRET` | Server auth secret. Production requires at least 32 characters. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Resend credentials and verified sender for real email delivery. |
| `AI_MOCK` | Optional deterministic local suggestions when set to `1`. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional live AI configuration. |

For production, use Node.js 24 and run `node server.mjs` with environment variables supplied by the host. Set `HOST=0.0.0.0` when the host requires it, terminate HTTPS at a trusted proxy, and preserve the public Host header for origin validation. Use Supabase for cloud deployment, or store SQLite and its WAL files on a writable persistent volume. Back up the database and verify real email delivery and persistence across restart before sharing the deployment.

## Supabase PostgreSQL

Install packages with `pnpm install --frozen-lockfile`. The server uses
PostgreSQL when `DATABASE_URL` is set, and SQLite for local development
when it is unset. Supabase supplies the database only. The Node app still
serves the frontend, API, and Resend email-code flow.

1. In Supabase, create a project and copy its **Session pooler** PostgreSQL
   connection string from **Connect**. Replace the password placeholder and
   percent-encode reserved characters in the password. Set `DATABASE_URL`
   in the Git-ignored `.env` or the host environment. Keep the URL server-side.
2. With the app stopped for writes during the final migration, import the
   current SQLite database into the empty Supabase project.

   ```sh
   node --env-file=.env database/import-sqlite.mjs /path/to/market.sqlite
   ```

   The import creates the private `bear_marketplace` schema and verifies
   the copied row counts before committing. It preserves IDs, account emails,
   listing photos, conversations, and messages. It rejects repeat imports and
   targets that already contain marketplace records. Existing codes and
   sessions expire at cutover; users sign in again using a new code.
3. Start with `node --env-file=.env server.mjs`. The app checks the cloud
   schema before serving requests. Keep a copy of the SQLite source until the
   hosted sign-in, listing CRUD, photos, and messages have been verified.

Table relationships are in `database/001_supabase.sql`. The backend continues
to enforce seller ownership and conversation participation. Supabase's Data API
does not need access to the private schema. Tests use local SQLite and embedded
PostgreSQL; a live Supabase connectivity check still requires project credentials.

## Deploy on Render

Create a Render Blueprint from the repository's `main` branch. The included
`render.yaml` defines a free Node web service and generates `AUTH_SECRET`.
Enter `DATABASE_URL`, `RESEND_API_KEY`, and `EMAIL_FROM` when prompted.
Use the imported Supabase database as the data source. The application
does not need a local disk in this deployment.

To enter the database password separately, set `DATABASE_URL` to
`postgresql://USERNAME@POOLER_HOST:5432/postgres` and add `DATABASE_PASSWORD`
as a separate secret environment variable. The server URL-encodes it.
## API

| Route | Contract |
| --- | --- |
| `GET /api/session` | Returns `{verified}`. |
| `POST /api/auth/request-code` | Accepts `{email}`. Codes expire in ten minutes, with five guesses, a one-minute resend interval, and a persistent shared delivery budget. |
| `POST /api/auth/verify-code` | Accepts `{email,code}` and establishes an eight-hour session. |
| `POST /api/auth/logout` | Revokes the session and clears the cookie. |
| `GET /api/listings` | Returns `{listings}` and supports `q`, `category`, `term`, `type`, and `mine=1`. |
| `GET /api/listings/:id` | Returns `{listing}`. Missing listings return 404. |
| `GET /api/listings/:id/photo` | Returns protected image bytes with `Cache-Control: private, no-store`. Supports HEAD. |
| `POST /api/listings` | Creates a listing. Requires `photo: {mime,base64}`. |
| `PATCH /api/listings/:id` | Owner-only update. Send all editable listing fields. Omit photo to retain it. |
| `DELETE /api/listings/:id` | Owner-only deletion. Returns `{deleted:true}`. |
| `POST /api/listings/:id/contact` | Opens or reuses a conversation and returns `{conversation:{id}}`. Self-contact returns 400. |
| `GET /api/conversations`, `POST /api/conversations` | Lists the viewer's conversations or starts the same contact flow using `{listingId}`. |
| `GET /api/conversations/:id` | Returns thread and messages to participants. |
| `POST /api/conversations/:id/messages` | Accepts `{body}` of 1–1,000 characters. |
| `POST /api/ai/suggest` | Accepts `{title,description,category?,condition?}` and returns `{suggestion:{title,description,category,condition,recommendations}}`. JSON body limit is 4 KiB. AI limits are five requests per account and 30 per app instance per minute. |

Listing reads and successful creates and updates share a serializer with `id,title,description,category,condition,term,type,priceCents,tradeTerms,pickupArea,sellerName,isOwner,photoUrl,createdAt`. Dates use ISO 8601. The API returns a display name when available and an ownership flag for the current viewer. Seller emails and account IDs stay private. Catalog IDs are defined in `public/catalog.mjs`; terms are `fall,spring,summer` and types are `sale,trade,free`.

## Testing and limitations

Run `npm test` using Node.js 24. Tests use temporary SQLite, embedded PostgreSQL, and mock email and AI providers. The HTTP tests need to bind a loopback port. See the [integration handoff](docs/marketplace-completion.md) for verification and manual test steps.

The feed displays up to 60 listings and messaging exposes the newest 100 conversations and 100 messages per thread without pagination. The AI request budget is in memory and resets on restart. AI output requires seller review. The upload validator checks image structure and dimensions, and the browser provides a fallback for images it cannot decode. Current photo uploads support a single still image.

## Account and inbox

Open **My account** to edit your display name, optional bio, and profile
photo. Your verified email is read-only and visible only to you. Conversation
participants can see each other's profile photo and bio inside their thread.

Use **Messages** to search your conversations, spot unread replies, and
return to an active listing. Opening a thread marks messages read as you
reach the latest reply. On mobile, **Inbox** returns to the conversation list.

The profile and unread-message migration applies on startup for configured
Supabase projects and on open for local SQLite databases.

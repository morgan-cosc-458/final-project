# Bear Marketplace

COSC 458 marketplace for verified Morgan State email users. The foundation uses Node.js 24, SQLite, and plain HTML, CSS, and JavaScript.

## Run locally

Requires Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
node --env-file=.env server.mjs
```

Open http://127.0.0.1:3000. Enter a synthetic @morgan.edu test address and read the local code from the terminal. This local mode binds to loopback and is disabled in production. The server applies the versioned SQLite schema at startup. Run checks with `node --test` or `npm test`.

## Hosted configuration

Use a Node host. If you deploy with SQLite, mount persistent storage. Set `NODE_ENV=production`, `HOST=0.0.0.0`, `DB_PATH` on a mounted volume for SQLite or `DATABASE_URL` for Supabase, and `AUTH_SECRET` to a securely generated random secret at least 32 characters long. Serve the app over HTTPS. Provide `RESEND_API_KEY` and a verified sender in `EMAIL_FROM` for the real email flow. Keep secrets in host configuration. Run `node server.mjs`.

## Integration contract

- `GET /api/session` reports `{verified}`.
- `POST /api/auth/request-code` accepts `{email}`.
- `POST /api/auth/verify-code` accepts `{email,code}` and establishes a cookie session.
- `POST /api/auth/logout` revokes the session and clears the cookie.
- Feature modules register handlers in `createApp({ features })`. The server calls them only for a verified API request and passes `{req,res,url,db,user,json,reply}`. Return true after handling a route and false otherwise. `json()` reads the body. `reply(status, body)` sends JSON. Protected photos should send bytes with `Cache-Control: private, no-store`. Extend the explicit asset map with your HTML, JavaScript, and CSS paths.
- Person 2 owns `POST /api/listings` and `PATCH/DELETE /api/listings/:id`. Person 3 owns `GET /api/listings` with `q`, `category`, `term`, `type`, and `mine=1` filters. Person 5 owns `GET /api/listings/:id` and its `/photo` and `/contact` subroutes. Person 4 owns `POST /api/ai/suggest`.
- Serialize listings with `id,title,description,category,condition,term,type,priceCents,tradeTerms,pickupArea,photoUrl,createdAt`. Photo writes use `{mime,base64}` with at most 1 MiB of decoded image data. Omitting photo on edit retains it.
- Type values are `sale,trade,free`. Term values are `fall,spring,summer`. Categories are `textbooks,electronics,dorm-furniture,supplies,clothing,other`. Conditions are `new,like-new,good,fair`. Pickup IDs use kebab-case of the agreed housing labels.

Email sign-in limits are five guesses per code, one resend per address per minute, and thirty send attempts per ten-minute window across the demo. The shared catalog for frontend and backend modules is `public/catalog.mjs`. Person 3 owns visual styling for the integrated site.

## Integrated features

The marketplace feed is at `/marketplace.html` and the seller dashboard
is at `/seller.html`. The server registers the listing write and read
routes, including authenticated listing and photo reads. The buyer item
page, seller contact flow, and AI integration are separate workstreams.

## Demo listings and messages

Run `node --env-file=.env server/seed.mjs` to load 25 fictional listings,
with fictional seller names and bundled AI-generated product photos.
The seed runs only in development and updates its sample data when rerun.

From a listing, choose **Message seller** to open a private conversation.
Use **Messages** in the navigation to reopen conversations and reply.
The browser checks for new messages every five seconds while the inbox
is visible. The SQLite database keeps messages after a listing is removed.
Only the verified buyer and seller can read or send messages in their thread.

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

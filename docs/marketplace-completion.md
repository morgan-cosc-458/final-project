# Marketplace completion handoff

Work started from remote main `6e1fb60` on `feature/marketplace-completion`. The earlier Person 3 handoff and screenshots remain branch-era evidence.

## Implemented user stories

- As a buyer, I can open a listing, view its photo and details, and message the seller from the item page.
- As a verified participant, I can reopen a conversation, reply, and retain access to messages after the listing is deleted.
- As a seller, I can open a listing directly for editing. I can report an item as Free when I enter through Donate an item, and validated uploads show an image preview.
- As a seller, I can generate and review suggestions, apply them to my draft or discard them, and keep editing manually if the service is unavailable.
- As a user following an old or invalid item link, I receive an explicit explanation. I can retry a failed load and sign in if my session has expired.

## Integration decisions

- The item page uses the existing detail and protected photo endpoints. `isOwner` is computed from the authenticated account. Successful listing reads and writes share one serializer with additive fields.
- The contact endpoint uses POST because opening a thread can create a row. It shares the conversation handler and unique conversation key used by the existing endpoint. Existing clients can continue calling either route.
- Listing updates and deletions verify affected rows on owner-scoped writes. Schema version 4 gives listings an SQLite `AUTOINCREMENT` key so a stale edit or link cannot target the next listing after a deletion. Newly uploaded photos must match the declared container and pass dimension checks. Existing stored photos are still served.
- The AI handler uses native fetch with an eight-second timeout, strict structured output, server-side response validation, and an optional deterministic mock. Only selected listing draft fields leave the server. User identity is used locally for rate limiting. The server keeps a structured condition suggestion only when it matches the condition the seller selected. With no selection it returns null. AI never invokes listing writes.
- The inbox schedules the next refresh after the current one completes. Session expiry routes back to sign-in, and shared navigation waits for a successful logout response before redirecting.

## Files created and modified

| Area | Paths |
| --- | --- |
| New item page | `public/item.html`, `public/item.js` |
| Server | `server.mjs`, `server/db.mjs`, `server/listing-reads.mjs`, `server/listing-writes.mjs`, `server/messages.mjs` |
| New server modules | `server/ai.mjs`, `server/image-format.mjs` |
| Existing browser workflows | `public/marketplace.js`, `public/messages.js`, `public/nav.mjs`, `public/seller.html`, `public/seller.js`, `public/styles.css`, `public/foundation.css` |
| Tests | `test/ai.test.mjs`, `test/database.test.mjs`, `test/fixtures/schema-v3.sql`, `test/listing-reads.test.mjs`, `test/listing-writes.test.mjs` |
| Setup and documentation | `.env.example`, `README.md`, this handoff |

## Database upgrade

Startup upgrades version 3 to version 4 in one transaction. It copies listings with explicit IDs and photo bytes, recreates the listing indexes, and checks foreign keys before committing. Foreign key actions are suspended on the migration connection during the rebuild so active conversations retain their listing links. The application restores FK enforcement before serving requests. Later listing deletion still sets the conversation's listing reference to null and retains its messages.

Version 3 kept no history of IDs already deleted. The upgrade reserves IDs above 1,000,000,000,000 for new listings on existing databases, while retaining any higher existing sequence value. Fresh installations start at 1. This separates new writes from ordinary legacy allocations. A manually assigned legacy ID in that range that was deleted before migration cannot be reconstructed from the database.

## Difficulties and verification

The original write test advertised arbitrary text as PNG. The real-format validator correctly rejected it, so the positive fixture now uses a real PNG. The old payload remains in a negative test. The feed field allowlist was updated for the intentional `isOwner` field. HTTP tests ran with loopback binding enabled because the sandbox restricts listening sockets.

The in-app browser's viewport override did not reproduce the requested 375 CSS pixels. A measurement at 600 CSS pixels confirmed the single-column item layout and no horizontal overflow. The browser showed the completed item page and photo during the run. No screenshot file was exported to the repository.

## Manual test steps

1. Seed a development database, start with `AI_MOCK=1`, and sign in using a synthetic account. Use a second account or browser profile for the seller.
2. Browse and combine keyword, category, semester, and type filters. Open the Free & Donate view and confirm only free items appear. Use an empty free view to check that Donate an item preselects Free.
3. In the seller dashboard, create a sale with a price, a trade with trade terms, and a free listing. Attach a genuine photo to each. Open each card and verify its facts and image. Try a mislabeled or malformed upload.
4. From the buyer account, send a message from the item page. From the seller account, open Messages and reply. Check that the buyer receives the reply on polling, and that revisiting contact reopens the same thread.
5. Generate mock suggestions, apply them and confirm the form changes without publishing. Generate again and discard. Restart without AI configuration and confirm that manual listing creation still works.
6. Edit and delete a disposable test listing. Check that editing without a replacement retains its photo, and that the old detail URL shows a deleted/missing state. Try an invalid ID and sign out before opening a valid item URL.
7. Test on a phone-sized viewport and by keyboard. To exercise item retry and inbox recovery, interrupt the connection, restore it, and check the appropriate recovery path.

### Browser checks performed

Verified synthetic sign-in, marketplace search, Free & Donate navigation, opening an item with its decoded photo, owner edit links, sale listing creation with a bundled JPEG, editing the sale, buyer message and seller reply, mock AI Apply and Discard, invalid/missing item states, sign-out, and the signed-out item state. Browser creation of trade and free listings, browser deletion, simulated network interruption, and phone-size checks across every page remain pending. Provider-backed AI, real hosted email delivery, and production deployment were outside the local verification.

### Automated result

Under Node.js 24.15.0, `npm test` passed 33 of 33 tests, including the original 22. New HTTP coverage includes item assets and missing records, viewer ownership, protected photo headers, shared contact and reuse, self-contact, rejection of invalid image content, trade and free creation, delete and recreate with a stale item link, delete and recreate during an in-flight edit, and AI authentication, validation, mock output, rate limits, malformed output, provider failure, timeout, and suppression of unsupported condition suggestions. File-backed upgrade coverage uses a version 3 fixture and verifies existing listings, photos, accounts, sessions, conversations, and messages, including sequence persistence after reopening. Fresh installation coverage verifies schema version 4 and ID allocation. The existing workspace database was not opened or changed for verification.

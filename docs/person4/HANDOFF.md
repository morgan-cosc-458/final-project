# Person 4: AI listing assistant

Handoff and report contribution, 2026-12-02. Owner: Nasif Ajilore.

The implementation, automated checks, local fixture/error checks, and live OpenAI browser checks below are complete. The confirmed scope is OpenAI only. Live sale suggestions were reviewed, applied, edited, and saved; a live free-item suggestion correctly returned no price. Hosted deployment and reconciliation of Trello scope/ownership remain pending.

## Contribution and attribution

This work builds on Taniyah Payton's earlier AI suggestion handler and seller-form integration. It does not claim authorship of that baseline, the seller dashboard, authentication, database integration, or the rest of the marketplace.

The Person 4 contribution updates the provider path to the OpenAI Responses API, adds the shared description/category/price contract, extracts a reusable browser assistant, preserves manual edits against stale responses, and expands automated coverage. The earlier nested response envelope remains available for older seller pages.

Work began from the latest shared `main` (`a20c39b`) on `person-4/live-ai-listing-assistant`. The search/filter and marketplace-completion branches were already integrated. The separate seller branch was reviewed; its older synchronous handler and duplicate server path were not reintroduced over the working seller implementation on main.

## User stories

1. As a verified Morgan seller, I can request a draft description, category, and estimated sale price from my item details.
2. As a seller, I can review a suggestion before applying it, then edit the result before saving my listing.
3. As a seller, I can discard a suggestion or continue posting manually when AI is unavailable, without losing my draft.
4. As a seller, I can keep newer manual changes without an older AI response overwriting them.
5. As a seller posting a trade or free item, I receive no sale-price suggestion.

## Implementation and files

| File | Contribution |
| --- | --- |
| `server/ai.mjs` | Verified-session checks, input validation, one server-side Responses request, structured result validation, deadline and response limits, safe errors, request budgets, and labeled development fixtures. |
| `public/ai-assistant.js` | Pending, review, applied, discarded, and error behavior; request cancellation; stale-draft checks; safe text rendering; apply without publishing. |
| `public/ai-assistant.css` | Assistant presentation and responsive review controls. |
| `public/seller.html` | Suggestion controls, preview, price-estimate notice, and disclosure of the item fields sent to the provider. |
| `public/seller.js` | Mounts the assistant on the existing seller form and resets it when changing or closing the editor. The existing Create/Save handler still publishes listings. |
| `server.mjs` | Serves the new assistant JavaScript and CSS assets. |
| `package.json` | Makes `npm start` load the optional Git-ignored `.env` file; host-provided environment variables take precedence. |
| `test/ai.test.mjs` | HTTP and provider-boundary regression tests. |
| `test/ai-assistant.test.mjs` | Browser-module state tests using controlled form elements and request fixtures. |
| `README.md`, `.env.example`, `docs/person4/HANDOFF.md` | Configuration, integration, test evidence, and contribution documentation. |

The browser makes a same-origin request to the existing Node server. The server calls the provider; credentials never enter browser code. Generating or applying a suggestion performs no listing database write. Saving uses the marketplace's existing listing endpoints and database adapter. Existing PostgreSQL/Supabase support and the local SQLite option remain in place.

## API and configuration

`POST /api/ai/suggest` requires a verified exact `@morgan.edu` account.

```json
{
  "title": "Software engineering textbook",
  "condition": "good",
  "type": "sale",
  "details": "Used copy with notes in the margins."
}
```

The response includes `{description,category,priceCents,source,suggestion}`. The legacy `suggestion` object contains `title`, `description`, `category`, `condition`, `priceCents`, and an empty `recommendations` array.

- Title: 1–100 characters. Item details: up to 1,500 characters. The browser discloses and sends only that description excerpt.
- Condition, category, and listing type use the existing catalog IDs. Canonical requests require a valid condition and type.
- Sale prices must be positive safe integers in US cents. Trade and free prices must be `null`. The UI labels sale prices as estimates.
- Older requests using `{title,description,category?,condition?}` are still accepted; because that format lacks a type, the compatibility path assumes sale.
- Incoming JSON is limited to 8 KiB. Provider response bodies are limited to 32 KiB; descriptions are limited to 2,000 characters. The server deadline is eight seconds and the browser deadline is twelve seconds.
- Errors use `{error:"message"}`: 401 for missing verification, 400 for invalid fields, 413 for an oversized request, 415 for an unsupported content type, 429 for the request budget, and 503 for missing credentials or provider failure. Existing cross-origin checks can return 403.
- Limits are five requests per account and thirty per app instance per minute. They are in memory and reset on process restart.

`OPENAI_API_KEY` and optional `OPENAI_MODEL` are server environment variables. The current default model is `gpt-6.1-terra`. Requests to that exact model set reasoning effort to `none`; other model overrides omit the reasoning option. Requests use structured output and `store: false`. Only selected item fields are sent; account identity, photos, contact information, and database records are not included automatically. Common email and phone-like patterns are redacted, but this is not a guarantee that all personal information is detected.

`AI_MOCK=1` enables deterministic development fixtures only outside production. Responses use `source: "fixture"`, and the preview explicitly states that OpenAI was not called. Missing credentials or provider errors return an error; they do not silently produce a basic suggestion. Manual listing creation remains available.

## Automated test evidence

Actual local full-suite result on 2026-12-02, after the model-default and startup changes:

```text
Command: npm test
Node: v24.22.3
Result: 102 tests, 102 passed, 0 failed, 0 skipped
Exit code: 0
Duration: 3442 ms
```

The AI tests cover authentication, cross-origin rejection, validation before provider calls, the canonical and legacy contracts, invalid or refused output, unavailable credentials, network failures, timeouts including stalled bodies, response-size limits, fixture labeling, and request budgets. Client tests cover review without mutation, apply without submit, manual-edit preservation, stale responses, cancellation, discard, errors, non-sale prices, and rendering provider text without HTML execution.

These checks use controlled provider responses. Client tests use a form-element harness. They do not establish live API success or hosted availability. Rerun `npm test` after further code changes.

## Browser evidence: local fixtures and unavailable AI

The following integrated browser checks were completed on 2026-12-02 using the separate local database `work/person4-demo.sqlite` and synthetic seller `demo-seller-1@morgan.edu`. The test edited seeded item 11, **Over-ear headphones**. These results used a deterministic fixture, not OpenAI, and do not establish hosted behavior.

1. **Review preserved the draft and saved record.** The preview explicitly displayed its fixture notice and a $25.00 suggestion. The original form and listing card still showed $28.00. Evidence: [01-fixture-review.jpg](screenshots/01-fixture-review.jpg).
2. **Apply and subsequent manual edits stayed unsaved.** Applying changed the editable price to $25.00 while the saved card remained $28.00. The seller then appended `Seller-reviewed demo description.` and changed the price to $24.00 before saving. Evidence: [02-applied-and-edited-unsaved.jpg](screenshots/02-applied-and-edited-unsaved.jpg).
3. **The existing Save Changes action persisted the reviewed result.** The item detail page showed the exact edited description and $24.00. Evidence: [03-saved-edited-listing.jpg](screenshots/03-saved-edited-listing.jpg).
4. **Unavailable AI preserved manual input.** After restarting the local server on port 3104 against the same database, with `AI_MOCK=0` and no API key, the seller entered `Manual entry still works when AI is unavailable. Padded wired headphones for study sessions.` and $23.00. Requesting a suggestion showed an explicit unavailable error and preserved both fields. Evidence: [04-unavailable-preserves-draft.jpg](screenshots/04-unavailable-preserves-draft.jpg).
5. **Manual saving worked after that error.** Save Changes succeeded, and the item detail page showed the exact new description and $23.00. Evidence: [05-manual-save-after-error.jpg](screenshots/05-manual-save-after-error.jpg). The browser console error list was empty during these checks.
6. **Free suggestions had no price; discard preserved the draft.** With fixtures re-enabled, selecting Free & Donate produced a review with no estimated price. Activating Discard with Enter removed the preview and reported that the draft was unchanged. Evidence: [06-free-item-no-price.jpg](screenshots/06-free-item-no-price.jpg).
7. **Applying a trade suggestion preserved trade terms and did not save.** The seller selected For Trade, entered `A desk lamp.`, requested a fixture, and applied it with Enter. The trade type and terms remained; no price was shown, and the saved card still showed the original sale listing at $23.00. Cancel closed the editor without publishing these changes. Evidence: [07-trade-applied-unsaved.jpg](screenshots/07-trade-applied-unsaved.jpg).

To repeat the numbered checks, use a disposable development database, synthetic accounts, and non-sensitive item details. Start with `npm start`; it loads the optional Git-ignored `.env`, while host-provided variables take precedence. Keep credentials and databases out of Git.

## Browser evidence: live OpenAI

These checks ran on 2026-12-02 against the local server started with `npm start` on port 3104, using the same disposable database, synthetic seller, and item 11. A server-side OpenAI key was configured, `AI_MOCK=0`, and the default model was `gpt-6.1-terra`. An initial provider `429 credit_balance_exhausted` response was resolved after the user added API credits; the successful runs required no code change. These are real provider results, separate from the fixtures above, and do not establish hosted deployment behavior.

8. **Live sale review preserved the current listing.** Submitted details were `Padded wired over-ear headphones. Used for study sessions. Good condition.` OpenAI returned `Padded wired over-ear headphones used for study sessions. Good condition.`, category Electronics, and an estimated $20.00. The form and saved listing remained at $23.00 during review. Evidence: [08-live-openai-review.jpg](screenshots/08-live-openai-review.jpg).
9. **Apply allowed manual edits without saving.** Applying updated the draft description and price to $20.00. The seller appended `Seller reviewed this listing before posting.` and changed the price to $18.00; the saved listing remained unchanged until Save Changes. Evidence: [09-live-applied-edited-unsaved.jpg](screenshots/09-live-applied-edited-unsaved.jpg).
10. **Save persisted the seller-reviewed result.** The item detail page showed `Padded wired over-ear headphones used for study sessions. Good condition. Seller reviewed this listing before posting.` and $18.00. Evidence: [10-live-saved-edited-listing.jpg](screenshots/10-live-saved-edited-listing.jpg).
11. **Live free-item output had a null price and could be discarded.** Details were `Padded wired over-ear headphones. Good condition. Giving away for free.` OpenAI returned `Free padded wired over-ear headphones in good condition.`, Electronics, and `priceCents: null`. The result passed server and client validation, and the review displayed no price. Discard followed by Cancel left the saved sale listing at $18.00. Evidence: [11-live-free-item-no-price.jpg](screenshots/11-live-free-item-no-price.jpg).

## Trello records and scope comparison

Read-only observation of [Bear Marketplace: Scrum Project](https://trello.com/b/aD1mXDIA/bear-marketplace-scrum-project) at **2026-12-02 12:40 UTC**:

| Card | Observed list/status | Assigned members | Due date |
| --- | --- | --- | --- |
| [AI Item Description Generator](https://trello.com/c/8ITEC43U/43-ai-item-description-generator) | Product Backlog | Obaloluwa Arulogun | Not set |
| [AI Price Recommendation](https://trello.com/c/EzkfUMhc/44-ai-price-recommendation) | Product Backlog | Obaloluwa Arulogun | Not set |
| [User 4: AI Item Description Generator](https://trello.com/c/g6b0C7Ly/10-user-4-ai-item-description-generator) | Sprint Backlog | Obaloluwa Arulogun | Not set |
| [User 5: AI Price Recommendation](https://trello.com/c/GirvkfAM/11-user-5-ai-price-recommendation) | Sprint Backlog | Obaloluwa Arulogun | Not set |
| [Plan AI Description and Price Features](https://trello.com/c/QL2BcyqU/17-plan-ai-description-and-price-features) | In Progress | Unassigned | Not set |
| [DEV/ Test Team: Taniyah, Nasif, Obaloluwa](https://trello.com/c/o0iKhYJt/3-dev-test-team-taniyah-nasif-obaloluwa) | Roles and Responsibilities | Taniyah Payton, Obaloluwa Arulogun, Nasif Ajilore | Not set |

Nasif is the Person 4 owner in the supplied work assignment; the four AI story cards currently name Obaloluwa. This is an ownership discrepancy to reconcile with the team, not a board reassignment. No cards, members, dates, or statuses were changed during this review. The observed backlog lists do not establish completion.

| Acceptance criteria | Current implementation and evidence |
| --- | --- |
| Description Sprint criteria 3, 5–8: generate from item details; edit, regenerate or ignore; show errors; post only after confirmation | Implemented. Live OpenAI browser checks verify generation, review/apply/edit/save, and discard. Fixture/error checks verify manual saving after an error; automated tests cover provider parsing and preservation of newer edits. |
| Description Sprint criteria 1–2 and 4: named description button, title/category prerequisite, suggestion initially in description field | The current combined **Suggest Listing Details** button requires title, condition, and type. It predicts category rather than requiring or sending the selected category in canonical requests. It shows a separate preview and changes the description only after Apply, following the Person 4 review/apply contract. These differ from the card's literal criteria. |
| Price Sprint criteria 3 and 5–8: recommended price or range; accept or ignore; exclude non-sale pricing; manual entry after failure | Implemented as one estimated sale price. The live run suggested $20.00, Apply filled that price, and the seller edited/saved $18.00. A live free result required a null price; trade was checked with fixtures. Error checks verify manual pricing/saving. Market-price accuracy was not assessed. |
| Price Sprint criteria 1–2: separate sale-only price button and title/category prerequisite | Price uses the combined suggestion button, available for all listing types; the price output is sale-only. A selected category is not a prerequisite. There is no separate **Get Price Recommendation** action. |
| Price Product story and Price Sprint criterion 4: similar Bear Marketplace listings, price range, and short reason | Not implemented. The server sends item facts only and does not query comparable listings. The shared contract returns one `priceCents` estimate, with no range or explanation. Sprint criterion 3 permits a single price, but that does not fulfill the broader Product story or the explanation criterion. |

The wider Trello price scope and these interaction differences need an explicit scope decision before the stories can be recorded as fully complete. No comparable-market pricing or explanation claim should appear in the demo/report for this implementation.

## Pending handoff items

- Stale pending responses have automated coverage but were not forced through a delayed provider in the browser. The browser checks used a narrow in-app window and exercised Enter activation for suggestion, apply, discard, and cancel; a full keyboard/accessibility audit and hosted mobile-device check are not claimed.
- Keep the README and example environment configuration aligned if the model or API behavior changes after this verified run.
- Confirm deployment configuration and hosted behavior with the integration owner. No hosted success or deployment change is claimed here.
- Reconcile the observed Trello ownership and acceptance-criteria differences above, then record actual agreed ownership, deadlines, and completion evidence. No board writes have been made; all observed due dates are unset.
- Provide the final screenshots and test results to Person 5 for the shared manual/report. Confirm the final presentation's ownership wording reflects Taniyah's baseline and this subsequent Person 4 contribution.

## Presentation script (about 60–90 seconds)

“My part focuses on the AI listing assistant, building on Taniyah's earlier integration. The goal is to help a student turn a few item details into a description, a suggested category, and an estimated price.

The seller enters a title, condition, and listing type, then selects Suggest Listing Details. The result appears in a review area before anything changes. The seller can discard it or apply it to the editable form. Applying a suggestion does not publish the listing. The seller can still correct the description or price, then use the regular Create Listing or Save Changes button.

We also handle failure. If suggestions are unavailable, the seller keeps their manual input and can finish posting. An older response cannot overwrite newer edits. Trade and free listings receive no sale price.

Our automated run passed 102 tests. We also tested real OpenAI suggestions in the local app, edited and saved a sale suggestion, and confirmed that a free-item suggestion had no price. Separate error checks confirmed that manual posting still works when AI is unavailable.”

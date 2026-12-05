# D699 Comments on country feature requests

A test venue owner can post a comment and another eligible venue in that country can read it. Staff can hide it while the suggestion and its votes stay visible. The owner and staff lists show no author name, venue, account or diagnostics. D689 (#1583) supplies the list, vote and moderation screens. Lane J’s watcher queued this on 5 December at 04:54. Lane G’s watcher recorded the owner’s “approved” for the D609 design on 8 November at 14:28 (`archive/questions-to-2026-11-08.md:205–207`). [D609 design](../specs/2026-11-07-cloud-operator-console-support-design.md)

## Decisions for the disposable demo

- Can current owners of eligible paired test venues post without first voting? Recommend the same eligibility as voting.
- Should hiding keep the text until teardown or clear it immediately? Recommend clearing it and keeping only the moderation record until teardown.
- Should authorised venue erasure remove comments it posted? Recommend yes. Approve a private source venue link now so a future purge can find those comments and the demo can record the hide in the source organisation’s audit. Without the link, the moderation history needs a different design. Portal removal only marks the installation. [Portal removal](../../../packages/registration/src/installations.ts#L274)

Before shared or production rollout, settle retention, deletion of comments under erased suggestions, audit retention and staff authority. The demo has no purge operation. [Lifecycle journal](../../data-lifecycle-journal.md#venue-lifecycle-journal) · [Audit retention](../../security-audit.md#retention-boundary)

## Build after watcher clearance

1. Append `109_country_feature_request_comments.sql` and register it in `migrate.ts`. Store the parent, public comment UUID, source venue, bounded text and creation and hide times. Add `feature_request_comment.hidden` and subject `feature_request_comment` to the migration audit checks and `security-audit.ts`. Update current schema pins and the empty table list in `fiscal-registry-schema.test.ts`.
2. In account-http `app.ts` and `country-feature-requests.ts`, add `/comments/list` and `/comments/post` under `/api/account/country-feature-requests`, with `{venueId,requestId}` and `{venueId,requestId,text}`. Reuse D689’s gate, session, origin, CSRF, venue, country and account limit. Trim text and reject lengths outside 1–2,000 characters or above 8,192 bytes. Return `{id,text}` for a post and `{comments}` with up to 50 newest visible items of that shape for a list. Lock the visible parent `FOR SHARE` for posts and recheck session before commit.
3. In `operator-venues.ts`, add `/feature-requests/comments/list` and `/feature-requests/comments/hide` under `/api/account/operator/venues` with `{requestId}` and `{requestId,commentId}`. Use the same anonymous projection. Lock the visible parent `FOR SHARE` then the comment `FOR NO KEY UPDATE`. Recheck fresh action proof after waits and before commit. Record the first hide and audit event together using the comment UUID, without text. The source organisation can see the event in its audit export. Unknown, foreign and hidden parents return the same 404 for every comment action.
4. Extend the country feature request and operator venue screens and controllers, `api.ts`, `app.ts` and `locale.ts`. Load one request’s comments on demand. Share literal text rendering next to `featureRequestItems`. Reuse confirmation and sign-in proof, and ignore replies after leaving the request.

## Checks

Start red. In real PostgreSQL, use account-http `country-feature-requests.test.ts` for posting authority, bounds, projection, refusal after a parent hide and upgrade of a saved suggestion. Use `operator-venues.test.ts` for proof expiry while waiting, repeat hides and audit rollback. Keep the migration history pins. Use `country-feature-requests-boundary.test.ts` for strict shapes and `country-feature-requests-browser.test.ts` for post, cross-venue read, hide and refresh. Build the portal and inspect both screens in English and Spanish, light and dark, at 390 and 1280 pixels. Run `pnpm typecheck` and update `docs/{backlog,box-error-reports,security-audit}.md`. Estimate 400–500 product lines and 280–380 test lines, plus guides. Budget three hours to open the product PR.

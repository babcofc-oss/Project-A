# Contact sourcing

Generate a recent, review-only worklist for a market using the same bundled
ZIP and distance logic as the catalog. Locations describe the source-backed
professional geography, not a residence.

```sh
node scripts/find-contact-sources.js catalog.json 10 --zip 18901 --radius 50 --recent-only
```

This dry run is free and does not search the web. With the existing authorized
search credential, `--search` looks up the queries. Separate queries for missing
work email and office phone can surface different official sources. The worklist
alternates between recent profiles missing one channel and recent profiles
missing both, before backfill. A reviewed affiliation can add a search limited
to its source host. A successful query is retained if a sibling query fails;
inspect the query counts. `SEARCH_INCOMPLETE` is not a clean zero-result, and
`SEARCH_FAILED` stops the batch with a nonzero exit. The worklist
also searches for downloadable leadership biographies: open the issuer's
leadership page to confirm it links to the PDF, then compare any displayed phone
with the issuer's headquarters number. A result URL
is a research lead, not an approval. A reviewer checks exact person, issuer,
current role, provenance, published purpose and recency. A business card linked
by the employer can supply a separately reviewed email. Retain only approved
identity fields and the work email; exclude mobile numbers and unrelated fields
from excerpts. Do not count generic
switchboards, board-duty routes or stale filings as current person contacts.

Keep contact evidence separate from permission. The public catalog must not
contain personal email addresses, personal phone numbers, or permission records.
A future private CRM flow can accept a consumer's preferred contact channel
directly, record the recipient, purpose and scope of permission, and honor
withdrawal and suppression. The search tool neither collects that data nor
authorizes outreach.

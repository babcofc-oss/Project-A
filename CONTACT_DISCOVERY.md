# Contact sourcing

After a validated and production-verified refresh, the run publishes a
`contact-enrichment-worklist` artifact keyed to the exact catalog SHA-256.
It queues each trigger-backed profile lacking either named work channel,
with all qualifying trigger references, the disclosed role, and missing
fields. The filing issuer and historical title are not treated as verified
current employment. The artifact contains no email or phone values and
does not call providers or assert unverified contacts.

The dashboard, CSV and JSON use three distinct stages: research only, one
verified work channel, and complete. Complete requires a qualifying trigger
and both a current named work email and a current named office phone;
reachability and consent remain separate unknowns.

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
An office line with a published, person-specific extension can qualify when
the exact extension is verified on the employer's named profile. The base
number alone never inherits that verification.

For a batch of reviewed employer cards, run
`python3 retrieve_profile_contacts.py --reviewed-cards bindings.json`.
Each private binding contains `person_id`, `name`, `organization`, `title`,
`domain`, `profile_url`, `profile_path`, `card_url`, `card_path`, and any
known `company_phones` to exclude. Use the exact organization and title as
published on the card, after checking current role and issuer relationship.
The batch reads local snapshots only, checks the named profile links to the
same-host card, and emits review candidates or visible rejects. Do not commit
full cards or candidate output. A candidate is not a verified contact or consent.

If a profile has no card, `--reviewed-markup bindings.json` checks a
same-employer profile snapshot for a work email explicitly published on its
JSON-LD Person record. Use the same binding identity fields, with `organization`
set to the current employer name; card fields are not used. Reject organization
emails, ambiguous people, outdated roles, personal domains and guessed emails.

For approved data sources, `node scripts/evaluate-contact-waterfall.js private.json`
scores overlapping vendor exports in order on one frozen cohort. The JSON
contains `asOf`, `cohort` (the benchmark's sample, including issuer and
missing fields), ordered `providers`, `bindings`, `candidates`, and
`decisions` as exercised in `test_contact_waterfall.js`. Independently review
an exact public employer source and retain its evidence privately before
recording a confirmed decision. A vendor match, provider deliverability label,
or two vendors agreeing does not verify the contact. Unconfirmed and conflicting
routes cannot increase coverage. Use only permitted exports; do not upload or
commit the input file or treat it as permission to publish or contact anyone.

To import approved bulk CSVs without manually transcribing candidates:

```sh
python3 scripts/import-contact-batch.py baseline.json \
  --provider provider_a provider-map.json vendor-export.csv \
  --as-of YYYY-MM-DD --bindings identity-review.json --output private-packet.json
node scripts/evaluate-contact-waterfall.js private-packet.json
```

Use a private working directory outside the checkout. Repeat `--provider`
with a different label to compare sources in order. The baseline must contain
the exact frozen cohort with `match_key` and `id` on every row. Map the export
headers for `match_key`, `name`, `employer`, `employer_domain`, `role`,
`observed_at`, and at least one of `work_email` or `office_phone`. A phone
mapping also requires `phone_type`, explicitly labeled `direct office`,
`direct work` or `work direct dial`. Do not set missing dates to today's
date or reclassify a mobile or unknown phone. Append independent reviewer
decisions via `--decisions` with a fresh output path after review. This is
an offline import, not a paid lookup, publication, or outreach operation.

Measure lift on a pinned cohort rather than comparing changing totals:
`node scripts/contact-review-queue.js --compare before.json after.json --recent-only`.
This separately tracks profiles with any named professional channel and both
channels. Additional triggers cannot inflate the result; a missing baseline
profile does not count as a success.

Keep contact evidence separate from permission. The public catalog must not
contain personal email addresses, personal phone numbers, or permission records.
A future private CRM flow can accept a consumer's preferred contact channel
directly, record the recipient, purpose and scope of permission, and honor
withdrawal and suppression. The search tool neither collects that data nor
authorizes outreach.

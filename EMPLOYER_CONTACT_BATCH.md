# MOCEAN: in-house employer contact enrichment

Run a frozen cohort against approved employer sources, without vendor credentials,
publishing contact data, or changing the public catalog. This is the acquisition
and triage layer; the existing reviewed-contact pipeline remains the publication
gate. A candidate is not an independently confirmed route, proof of reachability,
or permission to contact someone.

## Run the batch

1. Freeze the requested people, keeping their MOCEAN ID and issuer CIK. The input
   accepts the existing Doylestown baseline shape: JSON object with a `cohort`
   array, each row containing `id` and `issuer_cik`.
2. Use `scripts/find-contact-sources.js` to queue research and work highest-yield
   employers first. Approve employer directory/profile URLs and actual published
   purpose. Save permitted public source snapshots in a **private directory outside
   Git**; note the capture date and calculate SHA-256. Put the manifest alongside
   the snapshots. Allow only sources with a documented basis for this use.
3. In the manifest, make one `sources` entry per unique URL, and at most one
   `bindings` entry per person for this pass. Confirm the exact name, current
   title, employer and issuer relationship before approving a binding; filing
   issuer is not necessarily employer. A second professional role is not a
   substitute for this review. Do not mark investor, board, patient, media,
   regulatory, recruiting or other purpose-limited evidence as general.
4. Run:

   ```sh
   python3 employer_contact_batch.py /private/cohort.json /private/manifest.json \
     --as-of 2026-12-26 --review-output /private/new-review.json
   ```

   Omit `--review-output` for aggregate-only output. The optional receipt file
   must be new and outside Git; it is created owner-only. Keep it private.
   Duplicated contacts across people go to conflict review; review candidate
   provenance and published purpose before any separately authorized promotion.
   Use the source URL and byte digest to replay receipts. Recheck source and
   binding within 30 days or immediately on a job-change signal.

## Manifest fields

| Entry | Required keys |
|---|---|
| Source | `source_id`, `url`, `host` (exact page host), `domain` (approved employer mail domain), `employer`, `purpose`, `format`, `snapshot` (relative file), `captured_on`, `sha256`, `main_lines` (normalized company switchboards, or an explicitly empty array) |
| Binding | `id`, `issuer_cik` (as in the cohort), `source_id`, `name`, `title`, `employer`, `profile_url`, `purpose`, `reviewed_on`, `reviewed_identity` (true only after independent identity and role review) |

Top-level optional `suppressed_ids` prevents candidate output for those people.
Only `GENERAL_PROFESSIONAL` source and binding purpose enter extraction.

- `DIRECTORY_JSONLD`: index one page once. Match a single structured Person
  node by its exact approved profile URL, name, employer and role. Only
  employer-domain named emails and explicitly typed direct-office numbers
  are candidates. An untyped telephone is not a named work phone.
- `KNOWN_EMPLOYER_PROFILE`: reuse existing scoped FTI and RFE parsers for
  their exact allowlisted identities.
- `EMPLOYER_LINKED_VCARD`: store the named profile as the source snapshot
  and supply `card_url`, `card_snapshot`, `card_sha256`, and
  `card_captured_on` on its binding. The exact named profile must link to
  that card on the same approved host; the card must agree on name, employer,
  and title. The receipt retains both URLs and hashes. Only employer-domain
  email and explicitly work-typed phone are considered. Other publisher
  layouts stay in the manual discovery queue until supported.

### Measure lift without moving the denominator

Report frozen cohort size, employer snapshots indexed, reasons for unreviewed
and rejected rows, candidate any/email/phone/both, then independently verified
incremental any/both after review. Existing reviewed contacts replayed as positive
controls are not new yield. This CLI never writes the catalog or increases the
verified total. A private reviewer decision and the existing release path are
required before any authorized publication.

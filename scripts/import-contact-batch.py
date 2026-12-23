"""Turn authorized provider CSVs into a private MOCEAN review packet.

No network, no source catalog writes and no automatic contact verification.
The CLI writes a new file with mode 0600 and prints aggregate counts only.
"""
import argparse
import csv
import hashlib
import json
import os
import re
from datetime import date
from pathlib import Path

MAX_BYTES = 10_000_000
REQUIRED = {"match_key", "name", "employer", "employer_domain", "role", "observed_at"}
OPTIONAL = {"work_email", "office_phone", "phone_type"}
GENERIC_MAILBOX = re.compile(r"^(info|contact|hello|support|sales|office|reception|admin|investors|investorrelations|ir|press|media|team|help|legal|enquiries|inquiries)([+._-]|@)")


def bounded(path):
    with Path(path).open("rb") as handle:
        raw = handle.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Input exceeds size limit")
    return raw.decode("utf-8-sig")


def phone(value):
    if not re.fullmatch(r"[+() .0-9-]+", value):
        return None
    digits = re.sub(r"\D", "", value)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return "+1" + digits if re.fullmatch(r"[2-9]\d{2}[2-9]\d{6}", digits) else None


def load_provider(rows, label, mapping, cohort):
    if not re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", label):
        raise ValueError("Invalid provider label")
    if (not REQUIRED <= set(mapping) <= REQUIRED | OPTIONAL
            or len(set(mapping.values())) != len(mapping)
            or not ({"work_email", "office_phone"} & set(mapping))
            or "office_phone" in mapping and "phone_type" not in mapping):
        raise ValueError("Column map requires explicit identity, date, and work-channel fields")
    reader = csv.reader(rows, strict=True)
    headers = next(reader, [])
    if len(set(headers)) != len(headers) or not all(column in headers for column in mapping.values()):
        raise ValueError("Mapped header missing or ambiguous")
    indexes = {key: headers.index(column) for key, column in mapping.items()}
    candidates, misses, seen, ids = [], {}, set(), set()
    def miss(reason):
        misses[reason] = misses.get(reason, 0) + 1

    for number, values in enumerate(reader):
        if number >= 2_000:
            raise ValueError("Provider batch exceeds 2,000 CSV rows")
        if not values:
            continue
        if len(values) != len(headers):
            raise ValueError("CSV field count does not match the header")
        row = {key: values[index].strip() for key, index in indexes.items()}
        subject = cohort.get(row["match_key"])
        if subject is None:
            miss("OUTSIDE_COHORT")
            continue
        seen.add(row["match_key"])
        try:
            if date.fromisoformat(row["observed_at"]).isoformat() != row["observed_at"]:
                raise ValueError("Invalid observation date")
        except ValueError:
            miss("UNKNOWN_OBSERVATION_DATE")
            continue
        if any(not row[field] for field in REQUIRED):
            miss("INCOMPLETE_IDENTITY")
            continue
        email = row.get("work_email", "").lower()
        if email and (not re.fullmatch(r"[a-z0-9][a-z0-9._%+-]*@[a-z0-9.-]+",email)
                      or email.split("@")[-1] != row["employer_domain"].lower()
                      or GENERIC_MAILBOX.match(email)
                      or email.split("@")[-1] in {"gmail.com","yahoo.com","outlook.com","hotmail.com","icloud.com","aol.com"}):
            miss("EMAIL_NOT_NAMED_EMPLOYER_DOMAIN")
            email = None
        work_phone = row.get("office_phone", "")
        normalized = None
        if work_phone:
            if row.get("phone_type", "").lower() not in {"direct office", "direct work", "work direct dial"}:
                miss("PHONE_NOT_LABELED_DIRECT_OFFICE")
            else:
                normalized = phone(work_phone)
                if normalized is None:
                    miss("UNSUPPORTED_PHONE_FORMAT")
        for kind, target in [("EMAIL", email), ("PHONE", normalized)]:
            if not target or kind not in subject["missing_fields"]:
                continue
            identity = [label, subject["id"], kind, target, row["name"], row["employer"],
                        row["employer_domain"], row["role"], row["observed_at"]]
            dupe_key = tuple(identity)
            if dupe_key in ids:
                miss("DUPLICATE_CANDIDATE")
                continue
            ids.add(dupe_key)
            # Opaque stable reference for the same row; exclude the route from logs.
            cid = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
            candidates.append({"candidate_id": cid, "provider": label, "id": subject["id"],
                "kind": kind, "target": target, "scope": "DIRECT_WORK",
                "name": row["name"], "employer": row["employer"], "role": row["role"],
                "employer_domain": row["employer_domain"], "observed_at": row["observed_at"],
                **({"mobile": False} if kind == "PHONE" else {})})
    return candidates, {"people_with_provider_row": len(seen), "candidate_channels": len(candidates),
                        "people_with_candidate": len({row["id"] for row in candidates}), "excluded": misses}


def prepare(manifest, providers, bindings, decisions, as_of):
    members = manifest["cohort"]
    lookup = {m["match_key"]:m for m in members}
    if not 1 <= len(members) <= 200 or len(lookup) != len(members) or len({m["id"] for m in members}) != len(members):
        raise ValueError("Invalid or duplicate frozen cohort")
    if date.fromisoformat(as_of).isoformat() != as_of or as_of < manifest["asOf"]:
        raise ValueError("Review date cannot precede the frozen cohort")
    packet = {"cohort": members, "providers": [], "bindings": bindings,
              "candidates": [], "decisions": decisions, "asOf": as_of}
    summary = {"cohort": len(members), "providers": {}}
    for label, mapping, rows in providers:
        if label in summary["providers"]:
            raise ValueError("Duplicate provider label")
        candidates, counts = load_provider(rows, label, mapping, lookup)
        packet["providers"].append(label)
        packet["candidates"].extend(candidates)
        summary["providers"][label] = counts
    if not packet["providers"]:
        raise ValueError("At least one authorized export is required")
    return packet, summary


def main():
    import io
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cohort")
    parser.add_argument("--provider", nargs=3, action="append", required=True, metavar=("LABEL","MAP_JSON","CSV"))
    parser.add_argument("--as-of", required=True)
    parser.add_argument("--bindings")
    parser.add_argument("--decisions")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        providers=[(label,json.loads(bounded(mapping)),io.StringIO(bounded(csv_file),newline=""))
                   for label,mapping,csv_file in args.provider]
        packet, summary = prepare(json.loads(bounded(args.cohort)), providers,
            json.loads(bounded(args.bindings)) if args.bindings else [],
            json.loads(bounded(args.decisions)) if args.decisions else [], args.as_of)
        fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd,"w",encoding="utf-8") as stream:
            json.dump(packet,stream,ensure_ascii=False)
        print(json.dumps(summary))
    except (ValueError, KeyError, TypeError, OSError, csv.Error):
        parser.exit(1,"Invalid benchmark input or output already exists. No cohort or contact values were printed.\n")


if __name__ == "__main__":
    main()

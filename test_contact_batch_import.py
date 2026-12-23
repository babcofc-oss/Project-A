import importlib.util
import io
import json
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCRIPT = ROOT / "scripts" / "import-contact-batch.py"
SPEC = importlib.util.spec_from_file_location("contact_batch", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
COHORT = {"asOf":"2026-12-23","cohort":[
    {"match_key":"M001","id":"fixture-p1","name":"EXAMPLE ALEX","company":"Filing Issuer",
     "issuer_cik":"000001","missing_fields":["EMAIL","PHONE"]}]}
MAPPING = dict(zip(
    ["match_key","name","employer","employer_domain","role","observed_at","work_email","office_phone","phone_type"],
    ["Key","Name","Company","Domain","Role","Date","WorkMail","Phone","Type"]))
HEADER = ",".join(MAPPING.values()) + "\n"
ROW = 'M001,Alex Example,"Operations, Inc.",example.com,CFO,2026-12-23,alex@example.com,(202) 555-0100,direct office\n'
BINDING = {"id":"fixture-p1","issuer_cik":"000001","issuer_name":"Filing Issuer",
    "filing_name":"EXAMPLE ALEX","name":"Alex Example","employer":"Operations, Inc.","role":"CFO",
    "domain":"example.com","identity_url":"https://example.com/leadership/alex",
    "reviewed_at":"2026-12-23","shared_numbers":[]}


class BatchImport(unittest.TestCase):
    def test_alternate_employer_and_independent_review_through_evaluator(self):
        packet, stats = MODULE.prepare(COHORT,[("test",MAPPING,io.StringIO(HEADER+ROW))],
            [BINDING],[],"2026-12-23")
        self.assertEqual(stats["providers"]["test"]["people_with_candidate"],1)
        self.assertEqual([c["kind"] for c in packet["candidates"]],["EMAIL","PHONE"])
        with tempfile.TemporaryDirectory() as tmp:
            f=Path(tmp)/"private.json"
            def evaluate():
                f.write_text(json.dumps(packet))
                p=subprocess.check_output(["node",str(ROOT/"scripts"/"evaluate-contact-waterfall.js"),str(f)],text=True)
                self.assertNotIn("alex@example.com",p)
                return json.loads(p)
            self.assertEqual(evaluate()["after"],{"any":0,"both":0})
            for c in packet["candidates"]:
                packet["decisions"].append({"candidate_id":c["candidate_id"],"status":"CONFIRMED",
                  "source_url":"https://example.com/leadership/alex","reviewed_at":"2026-12-23",
                  "matched_target":c["target"],"evidence_sha256":"a"*64})
            self.assertEqual(evaluate()["after"],{"any":1,"both":1})
            packet["bindings"][0]={**BINDING,"employer":"Filing Issuer"}
            self.assertEqual(evaluate()["after"],{"any":0,"both":0})

    def test_unsafe_or_duplicate_rows_do_not_inflate_counts(self):
        raw=HEADER+ROW+ROW+ROW.replace("direct office","mobile")+ROW.replace("M001","M999")
        packet, stats=MODULE.prepare(COHORT,[("test",MAPPING,io.StringIO(raw))],[],[],"2026-12-23")
        self.assertEqual(len(packet["candidates"]),2)
        self.assertEqual(stats["providers"]["test"]["excluded"],
                         {"DUPLICATE_CANDIDATE":3,"OUTSIDE_COHORT":1,"PHONE_NOT_LABELED_DIRECT_OFFICE":1})
        with self.assertRaises(ValueError):
            MODULE.load_provider(io.StringIO(HEADER+ROW),"test",
                {k:v for k,v in MAPPING.items() if k!="phone_type"},{"M001":COHORT["cohort"][0]})

    def test_cli_private_output_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            for name,data in (("cohort.json",json.dumps(COHORT)),("map.json",json.dumps(MAPPING)),("raw.csv",HEADER+ROW)):
                (p/name).write_text(data)
            args=[sys.executable,str(SCRIPT),str(p/"cohort.json"),"--provider","test",str(p/"map.json"),
                  str(p/"raw.csv"),"--as-of","2026-12-23","--output",str(p/"result.json")]
            result=subprocess.run(args,capture_output=True,text=True,check=True)
            self.assertNotIn("alex@example.com",result.stdout)
            self.assertEqual(stat.S_IMODE((p/"result.json").stat().st_mode),0o600)
            self.assertNotEqual(subprocess.run(args,capture_output=True).returncode,0)

    def test_personal_or_shared_mailboxes_never_enter_packet(self):
        rows=HEADER+ROW.replace("alex@example.com","info@example.com")+ROW.replace("alex@example.com","alex@gmail.com").replace("example.com,CFO","gmail.com,CFO")
        packet, stats=MODULE.prepare(COHORT,[("test",MAPPING,io.StringIO(rows))],[],[],"2026-12-23")
        self.assertTrue(all(row["kind"]=="PHONE" for row in packet["candidates"]))
        self.assertEqual(stats["providers"]["test"]["excluded"]["EMAIL_NOT_NAMED_EMPLOYER_DOMAIN"],2)

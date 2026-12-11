"""Require production catalog to match the validated refresh."""
import hashlib
import time
import urllib.request
from pathlib import Path

URL = "https://project-a-jet.vercel.app/catalog.json"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def verify(expected, fetch, attempts=18, delay=15, sleep=time.sleep):
    print("Expected SHA256:", expected)
    for attempt in range(1, attempts + 1):
        try:
            actual = digest(fetch())
            print(f"Attempt {attempt}/{attempts}: production SHA256={actual}")
            if actual == expected:
                print("Production catalog matches validated refresh")
                return True
        except OSError as error:
            print(f"Attempt {attempt}/{attempts}: {type(error).__name__}: {error}")
        if attempt < attempts:
            sleep(delay)
    return False

def fetch_production():
    request = urllib.request.Request(URL, headers={
        "Cache-Control": "no-cache", "User-Agent": "Project A deployment verifier"
    })
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read()

if __name__ == "__main__":
    expected = digest(Path("catalog.json").read_bytes())
    if not verify(expected, fetch_production):
        raise SystemExit("Production catalog mismatch or unavailable; check Vercel deployment status.")

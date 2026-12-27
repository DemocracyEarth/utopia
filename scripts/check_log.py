#!/usr/bin/env python3
"""Checks a square's public log from outside, with nothing but Python 3:

    python3 check_log.py https://utopia.forum [number hash]

A number and its hash, kept from another day, must still be there. How the log is made: docs/log.md.
"""
import json
import sys
from hashlib import sha256
from urllib.request import Request, urlopen


def h(text):
    return sha256(text.encode()).hexdigest()


square, kept = sys.argv[1].rstrip("/"), sys.argv[2:4]
seq, last = 0, "0" * 64
for line in urlopen(Request(square + "/log.jsonl", headers={"User-Agent": "utopia-check-log"})):
    e = json.loads(line)
    data = json.dumps(e["data"], separators=(",", ":"), ensure_ascii=False)
    if e["seq"] != seq + 1 or e["prev"] != last or e["hash"] != h("\n".join([str(e["seq"]), e["at"], e["kind"], h(data), last])):
        sys.exit(f"Entry {seq + 1} is missing, or isn't what was written.")
    seq, last = e["seq"], e["hash"]
    if kept and seq == int(kept[0]) and last != kept[1]:
        sys.exit(f"Entry {seq} isn't the one you kept: the log was written again.")
if kept and int(kept[0]) > seq:
    sys.exit(f"The log had {kept[0]} entries when you kept that hash, and now it has {seq}.")
print(f"All {seq} entries are as they were written. Newest: {seq} {last}")

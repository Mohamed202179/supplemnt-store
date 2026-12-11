#!/usr/bin/env python3
"""بيطبع ::add-mask:: للباسورد اللي جوه connection string.

GitHub بيخفي قيمة السر نفسها في اللوج، لكن الباسورد لو ظهر لوحده في رسالة خطأ
من psql مش هيتخفي. السكربت ده بيقرا الرابط من stdin (مش من argv، عشان مايظهرش
في ps) وبيطبع سطر ::add-mask:: للباسورد بس. مفيش أي طباعة تانية.
"""
import sys
import urllib.parse

raw = sys.stdin.read().strip()
if not raw:
    sys.exit(0)
try:
    pw = urllib.parse.urlsplit(raw).password or ""
except ValueError:
    pw = ""
if pw:
    print("::add-mask::" + pw)

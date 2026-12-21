#!/usr/bin/env python3
"""Real PostgreSQL release gate. Only a fresh, loopback fixture DB is accepted."""
from __future__ import annotations

import json
import os
from pathlib import Path
import selectors
import shutil
import subprocess
import time
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
URL = os.environ.get("DATABASE_URL", "")
parsed = urlparse(URL)
if (parsed.scheme not in {"postgres", "postgresql"}
        or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}
        or parsed.path != "/kgn_release_fixture" or parsed.query or parsed.fragment):
    raise SystemExit("Refusing target: use a fresh loopback database named kgn_release_fixture")
if shutil.which("psql") is None:
    raise SystemExit("PostgreSQL psql client required")
COMMAND = ["psql", URL, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]


def sql(source: str, *, timeout: int = 45) -> str:
    result = subprocess.run(COMMAND, input=source, text=True, capture_output=True, timeout=timeout)
    if result.returncode:
        # No URL or credentials are printed. All queries operate on synthetic rows.
        raise AssertionError(result.stderr.strip() or result.stdout.strip())
    notices = [line for line in result.stderr.splitlines() if "PASS:" in line]
    for line in notices:
        print(line, flush=True)
    return result.stdout.strip()


def fixture(name: str) -> str:
    return (ROOT / "tests" / "fixtures" / name).read_text()


def migration_sources() -> str:
    hsn = (ROOT / "supabase/migrations/20261220093004_kgn_product_hsn_parts.sql").read_text()
    size = (ROOT / "pending-migrations/size-inventory.sql").read_text()
    # The candidate is self-contained. Strip only its outer transaction, so this
    # gate can also prove that both release changes roll back together.
    lines = size.splitlines()
    begin = [i for i, line in enumerate(lines) if line.strip().upper() == "BEGIN;"]
    commit = [i for i, line in enumerate(lines) if line.strip().upper() == "COMMIT;"]
    if len(begin) != 1 or len(commit) != 1 or begin[0] >= commit[0]:
        raise AssertionError("Size migration transaction boundary changed; review the gate")
    size = "\n".join(line for i, line in enumerate(lines) if i not in {begin[0], commit[0]})
    return hsn + "\n" + size


def concurrent_reservation() -> None:
    """The second writer must wait, then observe the first committed reservation."""
    product = "10000000-0000-4000-8000-000000000002"
    first = "20000000-0000-4000-8000-000000000020"
    second = "20000000-0000-4000-8000-000000000021"
    a = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, text=True, bufsize=1)
    b = None
    try:
        assert a.stdin is not None and a.stdout is not None
        a.stdin.write("BEGIN; SET application_name='kgn_fixture_writer_a';\n"
                      f"SELECT public.fixture_order('{first}','{product}','S',6);\n"
                      "SELECT 'KGN_WRITER_A_READY';\n")
        a.stdin.flush()
        selector = selectors.DefaultSelector()
        selector.register(a.stdout, selectors.EVENT_READ)
        ready = False
        observed = ""
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if selector.select(timeout=0.2):
                observed += os.read(a.stdout.fileno(), 4096).decode()
                if "KGN_WRITER_A_READY" in observed:
                    ready = True
                    break
            if a.poll() is not None:
                break
        selector.close()
        if not ready:
            raise AssertionError("First reservation did not reach its uncommitted lock")
        b = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True)
        assert b.stdin is not None
        b.stdin.write("SET application_name='kgn_fixture_writer_b';\n"
                      f"SELECT public.fixture_order('{second}','{product}','S',6);\n")
        b.stdin.close()
        b.stdin = None
        blocked = False
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if sql("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE "
                   "application_name='kgn_fixture_writer_b' AND wait_event_type='Lock');") == "t":
                blocked = True
                break
            if b.poll() is not None:
                break
            time.sleep(0.1)
        if not blocked:
            raise AssertionError("Second writer did not wait for the shared product lock")
        a.stdin.write("COMMIT;\n\\q\n")
        a.stdin.close()
        a.stdin = None
        _, a_error = a.communicate(timeout=10)
        _, b_error = b.communicate(timeout=10)
        if a.returncode:
            raise AssertionError(a_error)
        if b.returncode == 0 or "Not enough unreserved stock" not in b_error:
            raise AssertionError("Concurrent oversell was not rejected: " + b_error)
        sql(f"""
          SELECT public.fixture_assert(
            (SELECT count(*)=1 FROM public.kgn_orders WHERE id IN ('{first}','{second}')),
            'concurrent same-size reservations cannot oversell');
          SELECT public.fixture_assert(
            (private.kgn_size_stock_summary('{product}')->'available'->>'S')::int=0,
            'waiting writer sees committed reservation');
          SELECT public.fixture_order('20000000-0000-4000-8000-000000000022','{product}','M',6);
          SELECT public.fixture_assert(
            (private.kgn_size_stock_summary('{product}')->'available'->>'M')::int=0,
            'other counted size can reserve independently');
        """)
    finally:
        for process in (a, b):
            if process is not None and process.poll() is None:
                process.kill()
                process.communicate(timeout=5)


version = sql("SELECT current_setting('server_version');")
if not version.startswith("17."):
    raise SystemExit("PostgreSQL 17 required for the production compatibility gate")
print("Native database engine: PostgreSQL " + version, flush=True)
sql(fixture("kgn-live-schema-20261221.sql"))
sql("BEGIN;\n" + fixture("kgn-release-seed.sql") + "\nCOMMIT;")
sql("CREATE TABLE public.fixture_dispatch_before AS SELECT "
    "pg_get_functiondef('public.kgn_manage_order(uuid,text,bigint,text,text,text)'::regprocedure) AS definition;")
migrations = migration_sources()
sql("BEGIN;\n" + migrations + "\nROLLBACK;")
sql("""
 SELECT public.fixture_assert(NOT EXISTS(SELECT 1 FROM information_schema.columns
   WHERE table_schema='public' AND table_name='products' AND column_name='hsn_parts'),
   'HSN migration rolls back cleanly');
 SELECT public.fixture_assert(to_regclass('private.kgn_size_inventory') IS NULL,
   'size migration rolls back cleanly');
 SELECT public.fixture_assert((SELECT definition=pg_get_functiondef(
   'public.kgn_manage_order(uuid,text,bigint,text,text,text)'::regprocedure)
   FROM public.fixture_dispatch_before),'rollback preserves original dispatch routine');
""")
sql("BEGIN;\n" + migrations + "\nCOMMIT;")
sql("BEGIN;\n" + fixture("kgn-release-assertions.sql") + "\nCOMMIT;")
concurrent_reservation()
passed = int(sql("SELECT count(*) FROM public.fixture_results;"))
if passed != 37:
    raise AssertionError(f"Unexpected assertion count: {passed}; expected 37")
print(json.dumps({"result": "PASS", "postgres": version, "assertions": passed,
                  "real_concurrent_sessions": True, "external_messages": 0,
                  "real_payments": 0, "production_mutations": 0}, sort_keys=True))

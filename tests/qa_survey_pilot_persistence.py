"""Run with a fresh disposable loopback database named course_survey_qa_* only."""
import concurrent.futures
import os
from pathlib import Path
import re
import select
import subprocess
import threading
from urllib.parse import urlsplit

uri = os.environ["SURVEY_QA_DATABASE_URL"]
parsed = urlsplit(uri)
assert parsed.scheme in ("postgres", "postgresql") and parsed.hostname == "127.0.0.1" and parsed.port
assert not parsed.query and not parsed.fragment and re.fullmatch(r"/course_survey_qa_[a-z0-9_]+", parsed.path)
psql = str(Path(os.environ["PG_BIN"]) / "psql")
base = [psql, uri, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]

def run(sql):
    p = subprocess.run(base, input=sql, text=True, capture_output=True, timeout=15)
    assert p.returncode == 0, "unexpected synthetic PostgreSQL failure"
    return p.stdout.strip()

assert run("SELECT to_regclass('public.enrollments') IS NULL AND to_regnamespace('survey_pilot_qa') IS NULL") == "t"
# Minimal product-shaped tables derived from the pinned course/enrollment migration.
run("""CREATE TABLE courses(id integer PRIMARY KEY, state text NOT NULL);
       CREATE TABLE enrollments(id integer PRIMARY KEY, course_id integer REFERENCES courses(id), user_id integer,
                                UNIQUE (course_id,user_id));
       INSERT INTO courses VALUES (10,'published'),(11,'published');
       INSERT INTO enrollments VALUES (20,10,30),(21,10,31),(22,11,32);""")
run((Path(__file__).resolve().parents[1] / "staging/survey-pilot-persistence.sql").read_text())
basis = int(run("""INSERT INTO survey_pilot_qa.basis(course_id,cohort_id,version,question,eligible_enrollment_ids)
                   VALUES (10,1,1,'Synthetic sample',ARRAY[20,21]) RETURNING id;"""))
before = int(run(f"INSERT INTO survey_pilot_qa.assignment(basis_id,phase,is_open) VALUES ({basis},'before',true) RETURNING id;"))
after = int(run(f"INSERT INTO survey_pilot_qa.assignment(basis_id,phase) VALUES ({basis},'after') RETURNING id;"))

def rejects(statement, sqlstate=None):
    out = subprocess.run(base + ["-v", "VERBOSITY=verbose"], input=statement, text=True, capture_output=True, timeout=15)
    assert out.returncode != 0, "synthetic PostgreSQL accepted a rejected operation"
    if sqlstate:
        assert sqlstate in out.stderr, "wrong synthetic PostgreSQL failure category"

rejects(f"UPDATE survey_pilot_qa.basis SET question='changed' WHERE id={basis}", "P0001")
rejects(f"UPDATE survey_pilot_qa.assignment SET phase='after' WHERE id={before}", "P0001")
rejects(f"INSERT INTO survey_pilot_qa.assignment(basis_id,phase) VALUES ({basis},'before')", "23505")
# A second published course may have a valid active grant, but it cannot answer this basis.
other_basis = int(run("""INSERT INTO survey_pilot_qa.basis(course_id,cohort_id,version,question,eligible_enrollment_ids)
                         VALUES (11,2,1,'Other sample',ARRAY[22]) RETURNING id;"""))
other_assignment = int(run(f"INSERT INTO survey_pilot_qa.assignment(basis_id,phase,is_open) VALUES ({other_basis},'before',true) RETURNING id;"))
rejects("""INSERT INTO survey_pilot_qa.basis(course_id,cohort_id,version,question,eligible_enrollment_ids)
           VALUES (11,2,2,'Duplicate sample',ARRAY[22,22]);""", "23514")

def submit(assignment,actor,score):
    return run(f"SELECT survey_pilot_qa.submit({assignment},{actor},{score});")

assert submit(after,30,4) == "unavailable"
assert submit(before,32,3) == "unavailable"
assert submit(other_assignment,30,3) == "unavailable"
run("UPDATE courses SET state=\x27draft\x27 WHERE id=11")
assert submit(other_assignment,32,3) == "unavailable"
assert submit(before,30,9) == "invalid"
barrier = threading.Barrier(2)
def competing(_):
    barrier.wait(timeout=5)
    return submit(before,30,2)
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    assert sorted(pool.map(competing,range(2))) == ["duplicate","inserted"]
assert submit(before,31,4) == "inserted"
run(f"UPDATE survey_pilot_qa.assignment SET is_open=false WHERE id={before};")
assert submit(before,30,5) == "unavailable"
run(f"UPDATE survey_pilot_qa.assignment SET is_open=true WHERE id IN ({before},{after});")
assert run(f"SELECT id FROM survey_pilot_qa.assignment WHERE basis_id={basis} AND phase='before'") == str(before)
assert submit(before,30,5) == "duplicate"
# The first accepted answer deliberately stays in an open transaction while the
# other connections attempt closure and grant removal. lock_timeout proves wait,
# not wall-clock timing between application requests.
with subprocess.Popen(base, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as first:
    try:
        first.stdin.write(f"BEGIN;\nSELECT survey_pilot_qa.submit({after},30,4);\n")
        first.stdin.flush()
        assert select.select([first.stdout], [], [], 10)[0], "first transaction did not reach the held point"
        assert first.stdout.readline().strip() == "inserted"
        rejects(f"SET lock_timeout='300ms'; UPDATE survey_pilot_qa.assignment SET is_open=false WHERE id={after}", "55P03")
        rejects("SET lock_timeout='300ms'; DELETE FROM enrollments WHERE id=20", "55P03")
        first.stdin.write("COMMIT;\n")
        first.stdin.flush()
        first.stdin.close()
        assert first.wait(timeout=10) == 0, "first transaction did not commit"
    finally:
        if first.poll() is None:
            first.kill()
            first.wait()
run(f"UPDATE survey_pilot_qa.assignment SET is_open=false WHERE id={after};")
assert submit(after,30,4) == "unavailable"
run(f"UPDATE survey_pilot_qa.assignment SET is_open=true WHERE id={after};")
assert submit(after,30,5) == "duplicate"
run("DELETE FROM enrollments WHERE id=20")
assert submit(after,30,4) == "unavailable"
run("DELETE FROM enrollments WHERE id=21")
assert submit(after,31,3) == "unavailable"
assert run(f"""SELECT count(*) FILTER(WHERE assignment_id={before}),
   count(*) FILTER(WHERE assignment_id={after}),
   (SELECT count(*) FROM survey_pilot_qa.answer b JOIN survey_pilot_qa.answer a USING (enrollment_id)
     WHERE b.assignment_id={before} AND a.assignment_id={after}),
   (SELECT cardinality(eligible_enrollment_ids) FROM survey_pilot_qa.basis WHERE id={basis})
   FROM survey_pilot_qa.answer""") == "2|1|1|2"
print("PASS real synthetic PostgreSQL assignment identity, concurrent uniqueness, active scope and frozen denominator")

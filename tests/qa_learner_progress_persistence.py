"""Exercise real PostgreSQL in a dedicated empty synthetic loopback DB."""
import concurrent.futures
import os
from pathlib import Path
import re
import select
import subprocess
import threading
from urllib.parse import urlsplit

uri=os.environ["PROGRESS_QA_DATABASE_URL"]
parsed=urlsplit(uri)
assert parsed.scheme in ("postgres","postgresql") and parsed.hostname=="127.0.0.1" and parsed.port
assert not parsed.query and not parsed.fragment and re.fullmatch(r"/course_progress_qa_[a-z0-9_]+",parsed.path)
cmd=[str(Path(os.environ["PG_BIN"])/"psql"),uri,"-X","-q","-A","-t","-v","ON_ERROR_STOP=1"]

def query(sql, rejection=None):
    result=subprocess.run(cmd+["-v","VERBOSITY=verbose"],input=sql,text=True,capture_output=True,timeout=15)
    if rejection:
        assert result.returncode and rejection in result.stderr, "expected synthetic lock rejection"
    else:
        assert result.returncode==0, "unexpected synthetic PostgreSQL failure"
    return result.stdout.strip()

assert query("SELECT to_regclass('public.enrollments') IS NULL AND to_regnamespace('learner_progress_qa') IS NULL")=="t"
query("""CREATE TABLE courses(id integer PRIMARY KEY,state text NOT NULL);
         CREATE TABLE enrollments(id integer PRIMARY KEY,course_id integer REFERENCES courses(id),user_id integer,UNIQUE(course_id,user_id));
         CREATE TABLE lessons(id integer PRIMARY KEY,course_id integer REFERENCES courses(id),updated_at timestamptz NOT NULL);
         INSERT INTO courses VALUES (10,'published'),(20,'published'),(30,'draft');
         INSERT INTO enrollments VALUES (1,10,11),(2,20,12),(3,30,11);
         INSERT INTO lessons VALUES (100,10,'2026-01-01'),(101,10,'2026-01-01'),(200,20,'2026-01-01'),(300,30,'2026-01-01');""")
query((Path(__file__).resolve().parents[1]/"staging/learner-progress-persistence.sql").read_text())
def statement(actor=11, grant=1, course=10, lesson=100, timestamp="2026-01-01", mark=True):
    return f"SELECT learner_progress_qa.apply({actor},{grant},{course},{lesson},'{timestamp}',{str(mark).lower()});"
for args in [{"actor":12},{"lesson":200},{"grant":2},{"course":20},{"grant":3,"course":30,"lesson":300}]:
    assert query(statement(**args))=="unavailable"
barrier=threading.Barrier(2)
def repeat(_):
    barrier.wait(timeout=5)
    return query(statement())
with concurrent.futures.ThreadPoolExecutor(2) as pool:
    assert list(pool.map(repeat,range(2)))==["marked","marked"]
assert query("SELECT count(*) FROM learner_progress_qa.completion")=="1"
assert query(statement(mark=False))=="unmarked"
assert query(statement(mark=False))=="unmarked"
query("UPDATE lessons SET updated_at='2026-01-02' WHERE id=100")
assert query(statement())=="unavailable"
assert query("SELECT count(*) FROM learner_progress_qa.completion")=="0"
with subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as first:
    try:
        first.stdin.write("BEGIN;\n"+statement(timestamp="2026-01-02")+"\n")
        first.stdin.flush()
        assert select.select([first.stdout],[],[],10)[0]
        assert first.stdout.readline().strip()=="marked"
        query("SET lock_timeout='300ms'; DELETE FROM enrollments WHERE id=1","55P03")
        query("SET lock_timeout='300ms'; UPDATE lessons SET course_id=20 WHERE id=100","55P03")
        first.stdin.write("COMMIT;\n")
        first.stdin.flush()
        first.stdin.close()
        assert first.wait(timeout=10)==0
    finally:
        if first.poll() is None:
            first.kill(); first.wait()
query("DELETE FROM enrollments WHERE id=1; INSERT INTO enrollments VALUES (4,10,11)")
assert query(statement(timestamp="2026-01-02",mark=False))=="unavailable"
assert query("SELECT count(*) FROM learner_progress_qa.completion WHERE enrollment_id=4")=="0"
assert query(statement(grant=4,timestamp="2026-01-02",mark=False))=="unmarked"
assert query(statement(grant=4,timestamp="2026-01-02"))=="marked"
assert query("SELECT string_agg(enrollment_id::text,',' ORDER BY enrollment_id) FROM learner_progress_qa.completion")=="1,4"
assert query(statement(actor=12,grant=2,course=20,lesson=200))=="marked"
assert query("SELECT count(*) FROM learner_progress_qa.completion WHERE user_id=12 AND course_id=20")=="1"
print("PASS synthetic PostgreSQL progress uniqueness, stale scope, revocation serialization and separate grants")

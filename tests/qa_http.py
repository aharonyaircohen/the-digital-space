"""Exercise a fresh LOCAL Payload test app with synthetic records only."""
from argparse import ArgumentParser
from http.cookiejar import CookieJar
import json
import re
from urllib.error import HTTPError
from urllib.parse import quote, urljoin, urlsplit
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import uuid4

def minimal_pdf(text):
    stream = b"BT /F1 12 Tf 18 42 Td (" + text + b") Tj ET\n"
    entries = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 60] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"endstream",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, entry in enumerate(entries, 1):
        offsets.append(len(pdf))
        pdf.extend(b"%d 0 obj\n%s\nendobj\n" % (i, entry))
    position = len(pdf)
    pdf.extend(b"xref\n0 %d\n0000000000 65535 f \n" % (len(offsets) + 1))
    for offset in offsets:
        pdf.extend(b"%010d 00000 n \n" % offset)
    pdf.extend(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(offsets) + 1, position))
    return bytes(pdf)


class Client:
    def __init__(self, base):
        self.base = base
        self.http = build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))

    def request(self, url, data=None, *, method=None, mime=None):
        full = urljoin(self.base, url)
        if urlsplit(full).netloc != urlsplit(self.base).netloc:
            raise ValueError(f"Refusing non-local origin: {full}")
        if isinstance(data, dict):
            data = json.dumps(data).encode()
            mime = "application/json"
        req = Request(full, data=data, headers={"Content-Type": mime} if mime else {}, method=method)
        try:
            res = self.http.open(req, timeout=35)
        except HTTPError as err:
            res = err
        with res:
            body = res.read()
            content = json.loads(body) if res.headers.get_content_type() == "application/json" else body
            return res.status, res.headers, content

    def json(self, url, data=None, *, expected=(200, 201), method=None):
        code, _, body = self.request(url, data, method=method)
        assert code in expected and isinstance(body, dict), (url, code, str(body)[:450])
        return body

    def signup(self, email, password, role="learner"):
        return self.json("/api/users", {"email": email, "name": "QA user", "password": password, "role": role})["doc"]

    def login(self, email, password):
        return self.json("/api/users/login", {"email": email, "password": password})


def upload(client, course, pdf, filename):
    boundary = "local-test-" + uuid4().hex
    payload = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"_payload\"\r\n\r\n"
        + json.dumps({"course": course})
        + f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/pdf\r\n\r\n"
    ).encode() + pdf + f"\r\n--{boundary}--\r\n".encode()
    status, _, result = client.request("/api/media", payload, mime=f"multipart/form-data; boundary={boundary}")
    assert status == 201, (status, str(result)[:450])
    return result["doc"]


def lexical(text):
    return {"root": {"children": [{"children": [{"detail": 0, "format": 0, "mode": "normal",
         "style": "", "text": text, "type": "text", "version": 1}], "direction": "rtl",
         "format": "", "indent": 0, "textFormat": 0, "type": "paragraph", "version": 1}],
         "direction": "rtl", "format": "", "indent": 0, "type": "root", "version": 1}}


def assert_file(client, url, expected):
    code, headers, content = client.request(url)
    assert code == 200 and headers.get_content_type() == "application/pdf" and content == expected, (
        url, code, headers.get_content_type(), str(content)[:200])


def assert_denied(client, url):
    code, _, _ = client.request(url)
    assert code in (401, 403, 404), (url, code)


def run(base, bootstrap):
    suffix = uuid4().hex[:10]
    password = "TemporarySynthetic-" + uuid4().hex
    admin = Client(base)
    if bootstrap:
        email = f"pilot-admin-{suffix}@example.invalid"
        info = admin.json("/api/users/first-register", {"email": email, "password": password})
        assert info["user"]["role"] == "admin", info
    else:
        email, password = bootstrap_values()
    assert admin.login(email, password)["user"]["role"] == "admin"
    learner_email = f"pilot-learner-{suffix}@example.invalid"
    outsider_email = f"pilot-outsider-{suffix}@example.invalid"
    member = admin.signup(learner_email, password)
    outsider_user = admin.signup(outsider_email, password)
    assert member["role"] == outsider_user["role"] == "learner"
    learner, outsider, logged_out = (Client(base) for _ in range(3))
    assert learner.login(learner_email, password)["user"]["id"] == member["id"]
    assert outsider.login(outsider_email, password)["user"]["id"] == outsider_user["id"]
    print("PASS distinct real Payload admin and learner sessions, plus an anonymous client")
    c1 = admin.json("/api/courses", {"title": "דממה חיה · בדיקה", "state": "draft"})["doc"]
    c2 = admin.json("/api/courses", {"title": "קורס בדיקה אחר", "state": "draft"})["doc"]
    draft = admin.json("/api/courses", {"title": "טיוטה לבדיקה", "state": "draft"})["doc"]
    docs = []
    for course, marker in [(c1, b"Living Silence test attachment"),
                           (c2, b"Other-course test attachment"), (draft, b"Draft test attachment")]:
        pdf = minimal_pdf(marker)
        asset = upload(admin, course["id"], pdf, "pilot-" + uuid4().hex[:8] + ".pdf")
        lesson = admin.json("/api/lessons", {"course": course["id"], "title": "שיעור בדיקה",
                            "body": lexical("טקסט דמה בלבד"), "attachment": asset["id"]})["doc"]
        attachment_url = asset.get("url") or "/api/media/file/" + quote(asset["filename"])
        assert_file(admin, attachment_url, pdf)
        docs.append((course, lesson, asset, attachment_url, pdf))
    for fixture in (c1, c2):
        admin.json(f"/api/courses/{fixture['id']}", {"state": "published"}, method="PATCH")
    print("PASS admin authored three courses/lessons and uploaded real PDFs; exact bytes served")
    for course, lesson, asset, url, pdf in docs:
        for no_access in (learner, outsider, logged_out):
            assert_denied(no_access, url)
            assert_denied(no_access, f"/api/lessons/{lesson['id']}")
    admin.json("/api/enrollments", {"course": c1["id"], "user": member["id"]})
    admin.json("/api/enrollments", {"course": draft["id"], "user": member["id"]})
    assert learner.json(f"/api/lessons/{docs[0][1]['id']}")["id"] == docs[0][1]["id"]
    assert_file(learner, docs[0][3], docs[0][4])
    for who in (outsider, logged_out):
        assert_denied(who, docs[0][3])
        assert_denied(who, f"/api/lessons/{docs[0][1]['id']}")
    for course, lesson, asset, asset_url, _ in docs[1:]:
        assert_denied(learner, asset_url)
        assert_denied(learner, f"/api/lessons/{lesson['id']}")
        assert_denied(learner, f"/api/courses/{course['id']}")
    print("PASS same direct attachment URL: permitted after matching enrollment, denied logged-out/outside enrollment; draft still denied")
    code, _, _ = learner.request("/api/courses", {"title": "Not allowed"})
    assert code == 403, code
    print("PASS learner cannot create course")


def bootstrap_values():
    import os
    return os.environ["QA_ADMIN_EMAIL"], os.environ["QA_ADMIN_PASSWORD"]


if __name__ == "__main__":
    p = ArgumentParser(description=__doc__)
    p.add_argument("base")
    p.add_argument("--bootstrap-empty", action="store_true",
                   help="Create first synthetic admin; use only a fresh QA database.")
    p.add_argument("--confirm-disposable-test-db", action="store_true", required=True)
    a = p.parse_args()
    assert re.fullmatch(r"http://127\.0\.0\.1:\d{1,5}/?", a.base), a.base
    run(a.base, a.bootstrap_empty)

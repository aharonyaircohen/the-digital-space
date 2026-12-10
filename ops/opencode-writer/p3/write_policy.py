"""Shared writer policy: capacity classification and handoff-file guards.

This module is imported by the P3 package and may be installed beside the
sandbox supervisor. It uses only stdlib and has no package-relative imports.
"""
from __future__ import annotations

import re
from pathlib import PurePosixPath

HANDOFF_BASENAMES = frozenset({'WRITER-RESULT.json', 'WRITER-REQUEST.json'})
# Git pathspec magic excludes matching paths at any depth (root and nested).
HANDOFF_PATHSPECS = ('--', '.', ':(exclude,glob)**/WRITER-RESULT.json',
                     ':(exclude,glob)**/WRITER-REQUEST.json')

_CAPACITY_PATTERNS = (
    re.compile(r'\bhttp\s*429\b', re.I),
    re.compile(r'\b429\b'),
    re.compile(r'free\s+usage\s+exceeded', re.I),
    re.compile(r'rate[\s_-]*limit', re.I),
    re.compile(r'\bquota\b', re.I),
    re.compile(r'at\s+capacity', re.I),
    re.compile(r'\boverloaded\b', re.I),
    re.compile(r'provider\s+(?:returned\s+)?503', re.I),
    re.compile(r'\b503\b.*\b(provider|overload|capacity|unavailable)\b', re.I),
    re.compile(r'\b(provider|overload|capacity|unavailable)\b.*\b503\b', re.I),
)

_LIFECYCLE_REASONS = frozenset({
    'timeout', 'signal', 'teardown-failed', 'unit-not-quiescent',
    'spawn-error', 'chain-deadline', 'snapshot-failed', 'collection-failed',
    'invalid-patch', 'empty-patch', 'error-event', 'missing-catalog',
    'nonzero-exit', 'invalid-answer',
})


def is_handoff_name(name: str) -> bool:
    """True when a repo-relative path is a guarded handoff protocol file."""
    if not name:
        return False
    # Normalize Git-quoted/escaped names are decoded before calling when possible;
    # this catches plain paths and basename matches.
    return PurePosixPath(name).name in HANDOFF_BASENAMES


def normalize_git_path_token(token: str) -> str:
    """Decode a porcelain/diff path token enough for basename checks.

    Git may quote paths containing spaces/quotes/control chars. We decode the
    common C-string escapes used by porcelain v1 and diff headers.
    """
    if len(token) >= 2 and token.startswith('"') and token.endswith('"'):
        body = token[1:-1]
        out = []
        i = 0
        while i < len(body):
            ch = body[i]
            if ch != '\\':
                out.append(ch)
                i += 1
                continue
            i += 1
            if i >= len(body):
                out.append('\\')
                break
            esc = body[i]
            if esc in '"\\':
                out.append(esc)
                i += 1
            elif esc in 'tnr':
                out.append({'t': '\t', 'n': '\n', 'r': '\r'}[esc])
                i += 1
            elif esc in '01234567':
                octal = esc
                i += 1
                for _ in range(2):
                    if i < len(body) and body[i] in '01234567':
                        octal += body[i]
                        i += 1
                    else:
                        break
                out.append(chr(int(octal, 8)))
            else:
                out.append(esc)
                i += 1
        return ''.join(out)
    return token


def excluded_handoff_paths_from_status(status_bytes: bytes) -> list[str]:
    """Return repo-relative handoff paths found in porcelain v1 status bytes."""
    found = []
    text = status_bytes.decode('utf-8', errors='replace')
    for line in text.splitlines():
        if not line:
            continue
        path = _status_path(line)
        if path is None:
            continue
        # Renames/copies include both sides.
        for candidate in _split_rename(path):
            normalized = normalize_git_path_token(candidate)
            if is_handoff_name(normalized):
                found.append(normalized)
    # Preserve order but dedupe.
    seen = set()
    out = []
    for item in found:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _status_path(line: str) -> str | None:
    # Porcelain v1: XY<space>path, or XY<space>orig -> path for renames/copies.
    if len(line) < 4:
        return None
    return line[3:]


def _split_rename(path: str) -> list[str]:
    # Porcelain v1 uses "orig -> dest" for renames/copies.
    arrow = ' -> '
    if arrow in path:
        left, right = path.split(arrow, 1)
        return [left, right]
    return [path]


def filter_status_bytes(status_bytes: bytes) -> tuple[bytes, list[str]]:
    """Remove handoff-file entries from porcelain v1 status output."""
    excluded = excluded_handoff_paths_from_status(status_bytes)
    if not excluded:
        return status_bytes, []
    kept = []
    text = status_bytes.decode('utf-8', errors='replace')
    for line in text.splitlines(keepends=True):
        raw = line[:-1] if line.endswith('\n') else line
        path = _status_path(raw)
        if path is None:
            kept.append(line)
            continue
        candidates = [normalize_git_path_token(c) for c in _split_rename(path)]
        if any(is_handoff_name(c) for c in candidates):
            continue
        kept.append(line)
    return ''.join(kept).encode('utf-8'), excluded


def _diff_section_paths(section: bytes) -> list[str]:
    # First line is "diff --git a/... b/..." (or quoted forms).
    first = section.split(b'\n', 1)[0]
    try:
        line = first.decode('utf-8', errors='replace')
    except Exception:
        line = ''
    paths = []
    # Prefer +++/--- lines which are unambiguous.
    for raw in section.splitlines()[:10]:
        try:
            text = raw.decode('utf-8', errors='replace')
        except Exception:
            continue
        if text.startswith('+++ b/') or text.startswith('--- a/'):
            paths.append(normalize_git_path_token(text[6:]))
        elif text.startswith('+++ ') or text.startswith('--- '):
            token = text[4:]
            if token == '/dev/null':
                continue
            if token.startswith('b/') or token.startswith('a/'):
                token = token[2:]
            paths.append(normalize_git_path_token(token))
        elif text.startswith('rename from ') or text.startswith('copy from '):
            paths.append(normalize_git_path_token(text.split(' ', 2)[2]))
        elif text.startswith('rename to ') or text.startswith('copy to '):
            paths.append(normalize_git_path_token(text.split(' ', 2)[2]))
    # Fallback to diff --git header parsing.
    if not paths and line.startswith('diff --git '):
        payload = line[len('diff --git '):]
        parts = _split_diff_git_header(payload)
        for part in parts:
            if part.startswith('a/') or part.startswith('b/'):
                part = part[2:]
            paths.append(normalize_git_path_token(part))
    return paths


def _split_diff_git_header(payload: str) -> list[str]:
    # Handles quoted and unquoted forms.
    tokens = []
    i = 0
    while i < len(payload):
        while i < len(payload) and payload[i] == ' ':
            i += 1
        if i >= len(payload):
            break
        if payload[i] == '"':
            j = i + 1
            while j < len(payload):
                if payload[j] == '\\':
                    j += 2
                    continue
                if payload[j] == '"':
                    j += 1
                    break
                j += 1
            tokens.append(payload[i:j])
            i = j
        else:
            j = i
            while j < len(payload) and payload[j] != ' ':
                j += 1
            tokens.append(payload[i:j])
            i = j
    if len(tokens) == 2:
        return tokens
    # Unquoted paths with spaces are ambiguous; best effort split in middle.
    mid = payload.find(' b/')
    if mid > 0:
        return [payload[:mid], payload[mid + 1:]]
    return [payload]


def filter_patch_bytes(patch_bytes: bytes) -> tuple[bytes, list[str]]:
    """Remove diff sections touching handoff protocol files."""
    if not patch_bytes:
        return patch_bytes, []
    marker = b'diff --git '
    parts = []
    # Preserve preamble if any (unlikely for git diff).
    if patch_bytes.startswith(marker):
        chunks = patch_bytes.split(marker)
        for chunk in chunks[1:]:
            parts.append(marker + chunk)
    else:
        idx = patch_bytes.find(b'\n' + marker)
        if idx == -1:
            # Unknown format; do not guess.
            return patch_bytes, []
        preamble = patch_bytes[:idx + 1]
        rest = patch_bytes[idx + 1:]
        chunks = rest.split(marker)
        kept = [preamble]
        excluded = []
        for chunk in chunks[1:]:
            section = marker + chunk
            paths = _diff_section_paths(section)
            if any(is_handoff_name(p) for p in paths):
                excluded.extend([p for p in paths if is_handoff_name(p)])
            else:
                kept.append(section)
        out = b''.join(kept)
        return out, _dedupe(excluded)
    kept = []
    excluded = []
    for section in parts:
        paths = _diff_section_paths(section)
        if any(is_handoff_name(p) for p in paths):
            excluded.extend([p for p in paths if is_handoff_name(p)])
        else:
            kept.append(section)
    return b''.join(kept), _dedupe(excluded)


def _dedupe(items: list[str]) -> list[str]:
    seen = set()
    out = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def has_error_event(stdout_bytes: bytes) -> bool:
    """Detect OpenCode JSON error events in stdout."""
    text = stdout_bytes.decode('utf-8', errors='replace')
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith('{'):
            continue
        # Cheap structural check before JSON parse to avoid false positives.
        if '"type"' not in line or '"error"' not in line:
            # Still catch explicit type:error.
            if '"type":"error"' not in line.replace(' ', ''):
                continue
        try:
            import json
            event = json.loads(line)
        except Exception:
            if '"type":"error"' in line.replace(' ', ''):
                return True
            continue
        if not isinstance(event, dict):
            continue
        etype = event.get('type')
        if etype == 'error':
            return True
        # Some formats nest error objects.
        if isinstance(event.get('error'), dict):
            return True
        part = event.get('part')
        if isinstance(part, dict) and part.get('type') == 'error':
            return True
    return False


def classify_failure(*, reason: str = 'exit', exit_code: int | None = None,
                     stdout_bytes: bytes = b'', stderr_bytes: bytes = b'',
                     collection_ok: bool = True, patch_valid: bool = True,
                     patch_empty: bool = False, had_error_event: bool | None = None) -> str:
    """Classify a writer attempt. Returns a stable failure class string.

    Lifecycle/collection failures take precedence over capacity text.
    """
    # Lifecycle/collection precedence.
    if not collection_ok:
        return 'collection-failed'
    if reason in ('timeout', 'signal', 'teardown-failed', 'unit-not-quiescent', 'spawn-error'):
        return reason
    if reason == 'snapshot-failed':
        return 'snapshot-failed'
    if reason == 'chain-deadline':
        return 'chain-deadline'

    # Determine error-event presence.
    error_event = has_error_event(stdout_bytes) if had_error_event is None else had_error_event

    # Successful exit still needs semantic checks.
    if reason == 'exit' and exit_code == 0:
        if not patch_valid:
            return 'invalid-patch'
        if patch_empty:
            return 'empty-patch'
        if error_event:
            # rc0 + error event is not a clean success; classify by content.
            cap = _capacity_match(stdout_bytes, stderr_bytes)
            return cap or 'error-event'
        return 'ok'

    # Non-zero / other failures: capacity only when it's not a lifecycle failure.
    cap = _capacity_match(stdout_bytes, stderr_bytes)
    if cap:
        # Error event with capacity text is capacity.
        return cap
    if error_event:
        return 'error-event'
    if reason == 'exit' and exit_code:
        return 'nonzero-exit'
    return reason or 'failed'


def is_capacity_failure(failure_class: str) -> bool:
    return failure_class in {
        'capacity-429', 'capacity-usage-exceeded', 'capacity-rate-limit',
        'capacity-quota', 'capacity-at-capacity', 'capacity-overloaded',
        'capacity-provider-503',
    }


def _capacity_match(stdout_bytes: bytes, stderr_bytes: bytes) -> str | None:
    # Search stderr first, then stdout; return specific class.
    haystacks = [
        stderr_bytes.decode('utf-8', errors='replace'),
        stdout_bytes.decode('utf-8', errors='replace'),
    ]
    combined = '\n'.join(haystacks)
    # Ordered from most specific.
    checks = [
        ('capacity-usage-exceeded', re.compile(r'free\s+usage\s+exceeded', re.I)),
        ('capacity-rate-limit', re.compile(r'rate[\s_-]*limit', re.I)),
        ('capacity-at-capacity', re.compile(r'at\s+capacity', re.I)),
        ('capacity-overloaded', re.compile(r'\boverloaded\b', re.I)),
        ('capacity-provider-503', re.compile(r'provider\s+(?:returned\s+)?503', re.I)),
        ('capacity-provider-503', re.compile(r'\b503\b.*\b(provider|overload|capacity|unavailable)\b', re.I)),
        ('capacity-provider-503', re.compile(r'\b(provider|overload|capacity|unavailable)\b.*\b503\b', re.I)),
        ('capacity-quota', re.compile(r'\bquota\b', re.I)),
        ('capacity-429', re.compile(r'\bhttp\s*429\b', re.I)),
        ('capacity-429', re.compile(r'\b429\b')),
    ]
    for name, pattern in checks:
        if pattern.search(combined):
            return name
    return None


def safe_artifact_name(model: str) -> str:
    """Filesystem-safe artifact component for a model id."""
    return re.sub(r'[^A-Za-z0-9._-]+', '_', model).strip('_')[:80] or 'model'

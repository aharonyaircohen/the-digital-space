#!/usr/bin/env python3
"""Offline-testable writer selection. No API before a fresh exact-ID catalog gate."""
import argparse
import csv
import json
import os
import signal
import sys
import tempfile
import time
from pathlib import Path

from adapters import Adapter, valid_patch
from process import CHAIN_SECONDS, PROBE_SECONDS
from profiles import PROFILES, CODEX_MARKER
import handoff
from write_policy import classify_failure, is_capacity_failure, safe_artifact_name


def answer_ok(raw):
    texts = []
    for line in raw.splitlines():
        try:
            event = json.loads(line)
        except (ValueError, TypeError):
            continue
        if isinstance(event, dict) and event.get('type') == 'text':
            part = event.get('part')
            if isinstance(part, dict) and part.get('type') == 'text':
                texts.append(part.get('text'))
    return texts == ['KOD_PROBE_OK']


def private_directory(parent):
    # Artifacts must survive wrapper scratch cleanup, including without a flag.
    if parent is None:
        parent = Path.cwd()
    if parent:
        parent = parent.resolve(strict=True)
        if not parent.is_dir():
            raise ValueError('artifact parent is not a directory')
    path = Path(tempfile.mkdtemp(prefix='kod-writer-', dir=parent))
    path.chmod(0o700)
    return path


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('command', choices=['profiles', 'catalog', 'probe', 'write',
                                      'handoff-request', 'handoff-wait', 'handoff-verify'])
    p.add_argument('--profile', choices=PROFILES, default='ocdev')
    p.add_argument('--artifacts-parent', type=Path, help='existing parent; private unique directory created inside')
    p.add_argument('--prompt', type=Path)
    p.add_argument('--job', default='')
    p.add_argument('--sha', default='')
    p.add_argument('--cwd', type=Path, default=Path.cwd(), help='Box worktree')
    p.add_argument('--mac-contract', type=Path, help='user-verified JSON argument contract, see HANDOFF')
    p.add_argument('--failed-rounds-evidence', type=Path,
                   help='external JSON: two failed OpenCode rounds; emits marker only after all models fail')
    handoff.add_arguments(p)
    return p


def _probe_rows_and_selected(a, d, adapter, available, deadline):
    rows, selected = [], None
    cancelled = False
    for number, model in enumerate(PROFILES[a.profile]):
        prefix = d / f'probe-{number:02}'
        out, err = Path(str(prefix) + '.stdout'), Path(str(prefix) + '.stderr')
        if model not in available:
            out.write_bytes(b'')
            err.write_bytes(b'')
            row = [model, '', '0.000', 'missing-catalog']
        elif cancelled or time.monotonic() >= deadline:
            out.write_bytes(b'')
            err.write_bytes(b'')
            row = [model, '', '0.000', 'chain-deadline']
        else:
            result = adapter.run_model(model, out, err,
                                       min(PROBE_SECONDS, deadline - time.monotonic()))
            fatal = result.reason in ('signal', 'teardown-failed', 'unit-not-quiescent')
            ok = not fatal and result.rc == 0 and answer_ok(out.read_bytes())
            reason = 'ok' if ok else (result.reason if result.reason != 'exit' else
                                     'nonzero-exit' if result.rc else 'invalid-answer')
            cancelled = cancelled or fatal
            row = [model, result.rc, f'{result.duration:.3f}', reason]
            if ok and selected is None:
                selected = model
        rows.append(row)
    with (d / 'probes.tsv').open('w', newline='') as stream:
        writer = csv.writer(stream, delimiter='\t')
        writer.writerow(['model', 'exit', 'duration_seconds', 'reason'])
        writer.writerows(rows)
    return rows, selected, cancelled


def _attempt_record(model, result, failure_class, patch_path, patch_bytes, excluded_handoff):
    return {
        'model': model,
        'exit': result.rc,
        'durationSeconds': round(result.duration, 3),
        'failureClass': failure_class,
        'patchBytes': patch_bytes,
        'patchArtifact': patch_path.name if patch_path else None,
        'excludedHandoffFiles': excluded_handoff,
    }


def _write_attempts(a, d, adapter, selected, deadline):
    """Bounded write attempts. Only capacity failures advance to next candidate."""
    attempts = []
    final = None
    accepted = None
    last_partial = None
    # Later probe failures are advisory; preserve the configured profile order.
    chain = PROFILES[a.profile]
    candidates = chain[chain.index(selected):]

    available = set(getattr(adapter, 'available_models', set()))
    if not available:
        # Fallback: allow selected and any model not known-missing.
        available = None

    for index, model in enumerate(candidates):
        if available is not None and model not in available:
            continue
        remaining = deadline - time.monotonic()
        if remaining <= 0 or getattr(a, 'stop_requested', False):
            # No attempt started after deadline.
            break
        patch_name = f'write-{len(attempts):02d}-{safe_artifact_name(model)}.patch'
        patch_path = d / patch_name
        status_path = d / f'write-{len(attempts):02d}-{safe_artifact_name(model)}.status.txt'
        result = adapter.write_attempt(model, remaining, patch_path=patch_path, status_path=status_path)
        stdout = _read_bytes(d / 'writer.stdout') + getattr(adapter, 'write_diagnostics', b'')
        stderr = _read_bytes(d / 'writer.stderr')
        patch_bytes = patch_path.stat().st_size if patch_path.is_file() else 0
        patch_is_valid = (adapter.last_patch_valid if hasattr(adapter, 'last_patch_valid')
                          else valid_patch(patch_path, d) if patch_bytes else False)
        excluded = getattr(adapter, 'last_excluded_handoff', [])
        failure_class = classify_failure(
            reason='signal' if getattr(a, 'stop_requested', False) else result.reason,
            exit_code=result.rc,
            stdout_bytes=stdout,
            stderr_bytes=stderr,
            collection_ok=getattr(adapter, 'collection_ok', True),
            patch_valid=patch_is_valid if result.rc == 0 else True,
            patch_empty=(patch_bytes == 0),
        )
        # For nonzero exits, invalid/empty patch does not override lifecycle precedence
        # except collection failure already handled. Keep failure class from classifier.
        record = _attempt_record(model, result, failure_class, patch_path, patch_bytes, excluded)
        attempts.append(record)
        final = result
        if patch_bytes > 0 and patch_is_valid:
            last_partial = patch_path
        accepted_patch = (result.rc == 0 and getattr(adapter, 'collection_ok', True)
                          and patch_is_valid and patch_bytes > 0 and failure_class == 'ok')
        if accepted_patch:
            _publish_latest(d, patch_path)
            accepted = record
            return attempts, final, accepted, last_partial
        # Capacity failure only advances.
        if not is_capacity_failure(failure_class):
            break
        next_candidates = [m for m in candidates[index + 1:] if available is None or m in available]
        if not next_candidates:
            break
        if time.monotonic() >= deadline or getattr(a, 'stop_requested', False):
            break
        # Preparation is destructive: require this attempt's verified save first.
        if not patch_path.is_file() or not adapter.prepare_next_attempt():
            record['failureClass'] = 'collection-failed'
            final = ResultLike(result.rc, result.duration, 'snapshot-failed')
            break
    # No accepted attempt.
    if last_partial and last_partial.is_file():
        _publish_latest(d, last_partial)
    else:
        # Keep existing latest.patch absent/empty only if none existed; do not replace good partial.
        pass
    return attempts, final, accepted, last_partial


class ResultLike:
    def __init__(self, rc, duration, reason):
        self.rc = rc
        self.duration = duration
        self.reason = reason


def _read_bytes(path):
    try:
        return Path(path).read_bytes()
    except OSError:
        return b''


def _publish_latest(directory, source):
    target = directory / 'latest.patch'
    tmp = directory / '.latest.patch.tmp'
    data = Path(source).read_bytes()
    tmp.write_bytes(data)
    os.replace(tmp, target)
    if target.read_bytes() != data:
        raise ValueError('latest.patch verification failed')


def execute(a, d):
    started = time.monotonic()
    deadline = started + CHAIN_SECONDS
    adapter = Adapter(a, d)
    adapter.deadline = deadline
    if a.command == 'write':
        if not a.prompt:
            raise ValueError('--prompt required')
        adapter.validate_write()
    catalog = adapter.run_model(None, d / 'catalog.stdout', d / 'catalog.stderr',
                                min(PROBE_SECONDS, max(0, deadline - time.monotonic())))
    if catalog.rc or catalog.reason in ('unit-not-quiescent', 'teardown-failed'):
        (d / 'catalog-result.json').write_text(json.dumps(vars(catalog)))
        raise ValueError('fresh catalog failed; no probes or writer invoked')
    available = set((d / 'catalog.stdout').read_text(errors='replace').splitlines())
    adapter.available_models = available
    if a.command == 'catalog':
        for model in PROFILES[a.profile]:
            print(model + '\t' + ('available' if model in available else 'missing-catalog'))
        return 0
    rows, selected, cancelled = _probe_rows_and_selected(a, d, adapter, available, deadline)
    metadata = {'profile': a.profile, 'selected': selected, 'writer_exit': None,
                'orchestration_exit': 1, 'code_written': False}
    if cancelled:
        metadata['cancelled'] = True
    elif not selected:
        if a.failed_rounds_evidence:
            evidence = json.loads(a.failed_rounds_evidence.read_text())
            if not isinstance(evidence, dict) or not isinstance(evidence.get('rounds'), list):
                raise ValueError('external evidence requires an object with rounds list')
            rounds = evidence['rounds']
            if (isinstance(evidence.get('verified_by'), str) and evidence['verified_by'].strip()
                    and len(rounds) >= 2 and all(isinstance(r, dict) for r in rounds[:2]) and
                    all(r.get('engine') == 'opencode' and r.get('failed') is True and
                        r.get('artifact') for r in rounds[:2])):
                metadata['external_fallback_marker'] = CODEX_MARKER
                print(CODEX_MARKER)
    elif a.command == 'probe':
        metadata['orchestration_exit'] = 0
    elif time.monotonic() < deadline:
        attempts, final, accepted, last_partial = _write_attempts(a, d, adapter, selected, deadline)
        metadata['attempts'] = attempts
        if hasattr(adapter, 'owned_job'):
            metadata['owned_job'] = adapter.owned_job
        if final is not None:
            metadata['writer_exit'] = final.rc
            metadata['writer_reason'] = final.reason
        if accepted:
            metadata['selected_written'] = accepted['model']
            metadata['code_written'] = True
            metadata['orchestration_exit'] = 0
        else:
            metadata['code_written'] = False
            metadata['orchestration_exit'] = 1
            if last_partial and last_partial.is_file():
                metadata['last_partial_patch'] = last_partial.name
    (d / 'result.json').write_text(json.dumps(metadata, indent=2) + '\n')
    return metadata['orchestration_exit']


def main():
    a = parser().parse_args()
    if a.command == 'profiles':
        print(json.dumps({k: list(v) for k, v in PROFILES.items()}, indent=2))
        return 0
    if a.command.startswith('handoff-'):
        try:
            return handoff.execute(a)
        except (OSError, ValueError, TypeError, KeyError):
            print('handoff-invalid-or-unverified', file=sys.stderr)
            return 12 if a.command == 'handoff-wait' else 2
    os.umask(0o077)
    d = None
    try:
        d = private_directory(a.artifacts_parent)
        print('artifacts=' + str(d), flush=True)
        # Defer stops during snapshot publication. The process runner supplies
        # its own signal-aware child teardown while a model is running.
        previous = {}
        def stop_requested(_signum, _frame):
            a.stop_requested = True
        for sig in (signal.SIGINT, signal.SIGTERM):
            previous[sig] = signal.signal(sig, stop_requested)
        try:
            return execute(a, d)
        finally:
            for sig, handler in previous.items():
                signal.signal(sig, handler)
    except (OSError, ValueError, KeyError) as exc:
        print(str(exc), file=sys.stderr)
        if d:
            (d / 'orchestration-error.txt').write_text(str(exc) + '\n')
        return 2


if __name__ == '__main__':
    sys.exit(main())

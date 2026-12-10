#!/usr/bin/env python3
"""Offline-testable writer selection. No API before a fresh exact-ID catalog gate."""
import argparse
import csv
import json
import os
import sys
import tempfile
import time
from pathlib import Path

from adapters import Adapter, valid_patch
from process import CHAIN_SECONDS, PROBE_SECONDS
from profiles import PROFILES, CODEX_MARKER
import handoff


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


def execute(a, d):
    started = time.monotonic()
    deadline = started + CHAIN_SECONDS
    adapter = Adapter(a, d)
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
    if a.command == 'catalog':
        for model in PROFILES[a.profile]:
            print(model + '\t' + ('available' if model in available else 'missing-catalog'))
        return 0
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
        result = adapter.write(selected, deadline - time.monotonic())
        metadata['writer_exit'] = result.rc
        if hasattr(adapter, 'owned_job'):
            metadata['owned_job'] = adapter.owned_job
        metadata['writer_reason'] = result.reason
        metadata['code_written'] = result.rc == 0 and adapter.collection_ok and valid_patch(d / 'latest.patch', d)
        metadata['orchestration_exit'] = 0 if metadata['code_written'] else 1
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
        return execute(a, d)
    except (OSError, ValueError, KeyError) as exc:
        print(str(exc), file=sys.stderr)
        if d:
            (d / 'orchestration-error.txt').write_text(str(exc) + '\n')
        return 2


if __name__ == '__main__':
    sys.exit(main())

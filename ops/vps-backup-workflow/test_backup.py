import ast
import json
import os
import pathlib
import re
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent

def load_backup_functions():
    tree = ast.parse((HERE / 'backup.py').read_text())
    safe = [n for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef))
            or (isinstance(n, ast.Assign) and any(isinstance(t, ast.Name)
                and t.id in ('REBUILDABLE_EXCLUSIONS', 'GIB') for t in n.targets))]
    ns = {}
    exec(compile(ast.Module(body=safe, type_ignores=[]), 'backup-functions', 'exec'), ns)
    return ns

class DockerMountTests(unittest.TestCase):
    def fixture(self):
        ns=load_backup_functions()
        cid='a'*64
        snapshot='/var/lib/containerd/io.containerd.snapshotter.v1.overlayfs/snapshots/'
        mounts=[{'target':p,'fstype':'ext4','options':'rw'} for p in ('/','/boot','/boot/efi')]
        overlay={'target':'/var/lib/docker/rootfs/overlayfs/'+cid,'fstype':'overlay',
                 'options':'rw,lowerdir='+snapshot+'1/fs:'+snapshot+'2/fs,upperdir='+snapshot+'3/fs,workdir='+snapshot+'3/work'}
        containers=[{'Id':cid,'Mounts':[{'Type':'bind','Source':'/opt/data'},
                                      {'Type':'volume','Source':'/var/lib/docker/volumes/data/_data'}]}]
        info={'DockerRootDir':'/var/lib/docker','Driver':'overlayfs',
              'DriverStatus':[['driver-type','io.containerd.snapshotter.v1']]}
        return ns,mounts,overlay,containers,info

    def test_verified_containerd_overlay_excluded_but_backing_data_preserved(self):
        ns,mounts,overlay,containers,info=self.fixture()
        self.assertTrue(callable(ns.get('classify_mounts')), 'Docker-aware mount classification missing')
        result=ns['classify_mounts'](mounts+[overlay],containers,[],info,'/var/lib/containerd','/srv/vps-backups')
        self.assertEqual(result['roots'],['/','/boot','/boot/efi'])
        self.assertEqual(result['docker_overlays'],[overlay['target']])
        self.assertIn('/opt/data',result['backing_paths'])
        self.assertIn('/var/lib/docker/volumes/data/_data',result['backing_paths'])
        self.assertTrue(any('/snapshots/3/fs' in p for p in result['backing_paths']))

    def test_overlay_layer_roles_fail_closed(self):
        ns,mounts,overlay,containers,info=self.fixture()
        malformed=dict(overlay,options=overlay['options'].replace('3/work','3/fs'))
        with self.assertRaisesRegex(RuntimeError,'Unverified Docker overlay backing'):
            ns['classify_mounts'](mounts+[malformed],containers,[],info,'/var/lib/containerd','/srv/vps-backups')

    def test_unknown_overlay_and_persistent_mounts_fail_closed(self):
        ns,mounts,overlay,containers,info=self.fixture()
        for extra in [dict(overlay,target='/opt/overlay'),dict(overlay,target='/var/lib/docker/rootfs/overlayfs/'+'b'*64),
                      {'target':'/mnt/external','fstype':'ext4','options':'rw'}]:
            with self.subTest(target=extra['target']),self.assertRaisesRegex(RuntimeError,'Unexpected persistent'):
                ns['classify_mounts'](mounts+[extra],containers,[],info,'/var/lib/containerd','/srv/vps-backups')

    def test_external_overlay_backing_and_excluded_bind_storage_fail_closed(self):
        ns,mounts,overlay,containers,info=self.fixture()
        outside=dict(overlay,options=overlay['options'].replace('/var/lib/containerd/','/mnt/external/'))
        with self.assertRaisesRegex(RuntimeError,'Unverified Docker overlay backing'):
            ns['classify_mounts'](mounts+[outside],containers,[],info,'/var/lib/containerd','/srv/vps-backups')
        for source,extra in [('/run/data',[{'target':'/run','fstype':'tmpfs'}]),('/srv/vps-backups/data',[])]:
            containers[0]['Mounts']=[{'Type':'bind','Source':source}]
            with self.subTest(source=source),self.assertRaisesRegex(RuntimeError,'Backing path'):
                ns['classify_mounts'](mounts+extra,containers,[],info,'/var/lib/containerd','/srv/vps-backups')

    def test_remote_volume_driver_or_local_mount_options_fail_closed(self):
        ns,mounts,overlay,containers,info=self.fixture()
        for driver,options in [('nfs',{}),('local',{'device':':/remote','type':'nfs'})]:
            volume={'Name':'external','Driver':driver,'Options':options,'Mountpoint':'/var/lib/docker/volumes/external/_data'}
            with self.subTest(driver=driver),self.assertRaisesRegex(RuntimeError,'Unverified Docker volume storage'):
                ns['classify_mounts'](mounts,containers,[volume],info,'/var/lib/containerd','/srv/vps-backups')

    def test_quiesced_mount_plan_drops_only_disappeared_overlay_exclusion(self):
        ns,mounts,overlay,containers,info=self.fixture()
        before=ns['classify_mounts'](mounts+[overlay],containers,[],info,'/var/lib/containerd','/srv/vps-backups')
        after=ns['classify_mounts'](mounts,containers,[],info,'/var/lib/containerd','/srv/vps-backups')
        self.assertIn(overlay['target'],before['exclusions'])
        self.assertNotIn(overlay['target'],after['exclusions'])
        self.assertIn('/opt/data',after['backing_paths'])

class DockerIntegrationTests(unittest.TestCase):
    def test_main_classifies_after_inspection_and_rescans_after_stop(self):
        tree=ast.parse((HERE/'backup.py').read_text())
        body=next(n.body for n in tree.body if isinstance(n,ast.Try))
        calls=[(i,ast.unparse(n)) for i,n in enumerate(body)]
        classify=[i for i,s in calls if 'classify_mounts(' in s]
        self.assertEqual(len(classify),2,'preflight and post-quiescence mount classification required')
        inspected=next(i for i,s in calls if "meta / 'containers.json'" in s)
        stopped=next(i for i,s in calls if "['docker', 'stop'" in s)
        synced=next(i for i,s in calls if "['sync']" in s)
        self.assertGreater(classify[0],inspected)
        self.assertGreater(classify[1],synced)
        self.assertGreater(classify[1],stopped)
        self.assertTrue(any('findmnt' in s for i,s in calls if synced<i<classify[1]))
        self.assertTrue(any('docker_overlays' in s and 'raise' in s for i,s in calls if i>classify[1]))

class StageIdentityTests(unittest.TestCase):
    def test_same_second_attempts_allocate_distinct_stage_and_hosted_names(self):
        import datetime
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('allocate_stage')), 'collision-safe stage allocation missing')
        with tempfile.TemporaryDirectory() as td:
            base=pathlib.Path(td);now=datetime.datetime(2026,10,9,1,0,34,tzinfo=datetime.timezone.utc)
            downloads=base/'downloads';downloads.mkdir()
            existing=downloads/'vps-full-20261009T010034Z.tar';existing.write_bytes(b'completed')
            (downloads/'vps-full-20261009T010035Z.tar.partial').write_bytes(b'incomplete')
            one=ns['allocate_stage'](base,now);two=ns['allocate_stage'](base,now)
            self.assertNotEqual(one[1],two[1]);self.assertNotEqual(one[2],two[2])
            self.assertEqual(one[0],'20261009T010036Z')
            self.assertRegex(two[1],r'^vps-full-[0-9]{8}T[0-9]{6}Z\.tar$')
            self.assertEqual(existing.read_bytes(),b'completed')
            self.assertTrue(one[2].is_dir());self.assertTrue(two[2].is_dir())

class RecoveryTests(unittest.TestCase):
    def test_recovers_indirectly_stopped_original_services(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            state = pathlib.Path(td) / 'recovery.json'
            state.write_text(json.dumps({'original': {'system':['packagekit.service'], 'user':[], 'timers':[], 'sockets':['docker.socket']}}))
            calls = []
            active = set()
            def ctl(args, user=False, check=True):
                calls.append(args)
                if args[0] == 'start':active.add(args[1])
                rc = 0 if args[0] != 'is-active' or args[-1] in active else 3
                return types.SimpleNamespace(returncode=rc, stdout=b'')
            ns.update(STATE=state, ctl=ctl)
            result = ns['recover']()
            self.assertIn(['start','packagekit.service'], calls)
            self.assertIn(['start','docker.socket'], calls)
            self.assertEqual(result['recovery_errors'], [])

    def test_successful_start_without_active_state_is_failure(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            state = pathlib.Path(td) / 'recovery.json'
            state.write_text(json.dumps({'stopped':['cron.service']}))
            def ctl(args, **kw):
                return types.SimpleNamespace(returncode=3 if args[0]=='is-active' else 0, stdout=b'')
            ns.update(STATE=state, ctl=ctl)
            result = ns['recover']()
            self.assertIn('inactive cron.service', result['recovery_errors'])

    def test_completed_recovery_is_idempotent(self):
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            state=pathlib.Path(td)/'recovery.json';state.write_text(json.dumps({'stopped':['cron.service']}))
            calls=[]
            def ctl(args, **kw):
                calls.append(args);return types.SimpleNamespace(returncode=0,stdout=b'')
            ns.update(STATE=state,ctl=ctl)
            ns['recover']();calls.clear();ns['recover']()
            self.assertEqual(calls,[])

    def test_thaw_returncode_does_not_hide_frozen_service(self):
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            state=pathlib.Path(td)/'recovery.json';state.write_text(json.dumps({'frozen':['hermes-webui.service']}))
            ns.update(STATE=state,ctl=lambda *a,**kw:types.SimpleNamespace(returncode=0,stdout=b'frozen\n'))
            self.assertIn('still frozen hermes-webui.service',ns['recover']()['recovery_errors'])

    def test_recover_cli_refuses_to_race_active_backup(self):
        import fcntl
        tree=ast.parse((HERE/'backup.py').read_text())
        node=next(n for n in tree.body if isinstance(n,ast.If) and 'sys.argv' in ast.unparse(n.test))
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);called=[]
            ns={'sys':types.SimpleNamespace(argv=['backup.py','recover'],exit=lambda code:None),
                'WF':root,'fcntl':fcntl,'recover':lambda:called.append(True) or {}}
            with (root/'lock').open('a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                with self.assertRaises(BlockingIOError):
                    exec(compile(ast.Module(body=[node],type_ignores=[]),'recover-cli','exec'),ns)
            self.assertEqual(called,[])

class ManifestTests(unittest.TestCase):
    def test_rescan_captures_new_files_and_reports_removed(self):
        ns = load_backup_functions()
        self.assertTrue(callable(ns.get('scan_manifest')), 'full quiesced manifest scan is missing')
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root/'removed').write_text('old')
            ex = {'mounts':[], 'workflow_directory':str(root/'output'), 'previous_backup_archives':[], 'runtime_sockets':[]}
            before, _ = ns['scan_manifest']([td], ex)
            (root/'removed').unlink();(root/'created').write_text('new')
            after, _ = ns['scan_manifest']([td], ex)
            self.assertIn('created', after[td])
            self.assertNotIn('removed', after[td])
            self.assertEqual(set(before[td])-set(after[td]), {'removed'})

    def test_legitimate_compressed_backup_named_files_are_included(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            for rel in ['usr/lib/backup.ko.xz','usr/share/man/backup.1.gz','usr/share/libbackup-data.tar','backups/old.tar.gz']:
                p=root/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_text('data')
            ex={'mounts':[],'workflow_directory':str(root/'output'),'previous_backup_archives':[],'runtime_sockets':[]}
            members,_=ns['scan_manifest']([td],ex)
            self.assertIn('usr/lib/backup.ko.xz',members[td])
            self.assertIn('usr/share/man/backup.1.gz',members[td])
            self.assertIn('usr/share/libbackup-data.tar',members[td])
            self.assertNotIn('backups/old.tar.gz',members[td])

class SpaceTests(unittest.TestCase):
    def test_scan_counts_occupied_blocks_once_for_hardlinks_and_sparse_files(self):
        import os
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            data = root / 'data'
            data.write_bytes(b'x' * 16384)
            os.link(data, root / 'shared-data')
            sparse = root / 'sparse'
            with sparse.open('wb') as f:
                f.seek(64 * 1024 * 1024)
                f.write(b'x')
            (root / 'link').symlink_to(data)
            ex = {'mounts': [], 'workflow_directory': str(root / 'output'),
                  'previous_backup_archives': [], 'runtime_sockets': []}
            members, occupied = ns['scan_manifest']([td], ex)
            unique = {}
            for rel in members[td]:
                s = (root / rel).lstat()
                unique[(s.st_dev, s.st_ino)] = s.st_blocks * 512
            self.assertEqual(occupied, sum(unique.values()))
            self.assertIn('shared-data', members[td])
            self.assertIn('sparse', members[td])
            self.assertLess(occupied, 64 * 1024 * 1024)

    def test_free_space_gate_uses_newest_sidecar_formula_and_occupied_fallback(self):
        ns = load_backup_functions()
        tree = ast.parse((HERE / 'backup.py').read_text())
        body = next(n.body for n in tree.body if isinstance(n, ast.Try))
        save_node = next(n for n in body if isinstance(n, ast.Expr)
                         and isinstance(n.value, ast.Call)
                         and isinstance(n.value.func, ast.Name)
                         and n.value.func.id == 'save'
                         and 'space-check.json' in ast.unparse(n))
        guard = body[body.index(save_node) + 1]
        self.assertIn('space[', ast.unparse(guard))
        code = compile(ast.Module(body=[save_node, guard], type_ignores=[]), 'space-gate', 'exec')
        gib = 10 * 1024 ** 3
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            metadata = root / 'metadata'; metadata.mkdir()
            tar_bytes = 37_014_016_000
            required = 2 * tar_bytes + gib
            (metadata / 'vps-full-20261208T161328Z.tar.json').write_text(json.dumps(
                {'status': 'success', 'filename': 'vps-full-20261208T161328Z.tar', 'bytes': tar_bytes}))
            for free, should_pass in [(required, True), (required - 1, False),
                                      (90_000_000_000, True), (54_000_000_000, False)]:
                written = []
                scope = {'meta': root, 'space': ns['space_report'](20000, free, metadata),
                         'save': lambda p, obj: written.append(obj)}
                with self.subTest(free=free):
                    if should_pass:
                        exec(code, scope)
                        self.assertEqual(written[0]['required_bytes'], required)
                        self.assertEqual(written[0]['basis'], 'newest-sidecar')
                        self.assertEqual(written[0]['estimated_peak'], 2 * tar_bytes)
                        self.assertEqual(written[0]['headroom'], gib)
                        self.assertTrue(written[0]['sufficient'])
                    else:
                        with self.assertRaisesRegex(RuntimeError, 'Insufficient'):
                            exec(code, scope)
            empty = root / 'empty'; empty.mkdir()
            fallback = ns['space_report'](20000, 19999, empty)
            self.assertEqual(fallback['required_bytes'], 20000)
            self.assertEqual(fallback['basis'], 'occupied-fallback')
            written = []
            with self.assertRaisesRegex(RuntimeError, 'Insufficient'):
                exec(code, {'meta': root, 'space': fallback, 'save': lambda p, obj: written.append(obj)})

class RetentionTests(unittest.TestCase):
    def fixture(self, root, names):
        import hashlib
        downloads = root / 'downloads'; downloads.mkdir(exist_ok=True)
        records = root / 'metadata'; records.mkdir(exist_ok=True)
        for name in names:
            payload = b'archive-' + name.encode()
            (downloads / name).write_bytes(payload)
            (records / (name + '.json')).write_text(json.dumps(
                {'status': 'success', 'filename': name, 'bytes': len(payload),
                 'sha256': hashlib.sha256(payload).hexdigest()}))
            (records / (name + '.sha256')).write_text('checksum')
            (records / (name + '.logs')).mkdir(exist_ok=True)
        return downloads, records

    def test_retention_preserves_every_pending_pull_and_all_metadata(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261005T010000Z.tar', 'vps-full-20261004T010000Z.tar',
                     'vps-full-20261003T010000Z.tar']
            downloads, records = self.fixture(root, names)
            unrelated = downloads / 'unregistered.tar'; unrelated.write_bytes(b'keep')
            result = {'removed': []}
            ns['note'] = lambda *a: None
            ns['preserve_pending_tars'](records, downloads, result)
            self.assertEqual(result['retained'], names)
            self.assertEqual(result['removed'], [])
            self.assertTrue((downloads / names[0]).exists())
            self.assertTrue(unrelated.exists())
            for name in names[1:]:
                self.assertTrue((downloads / name).exists())
                # Metadata is never deleted with an older tar (hard limit).
                self.assertTrue((records / (name + '.json')).exists())
                self.assertTrue((records / (name + '.sha256')).exists())
                self.assertTrue((records / (name + '.logs')).exists())

    def test_registration_rejects_traversal_and_changed_payload(self):
        import hashlib
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('registered_backup')), 'retention record validation is missing')
        with tempfile.TemporaryDirectory() as td:
            downloads=pathlib.Path(td);name='vps-full-20261003T120000Z.tar'
            archive=downloads/name;archive.write_bytes(b'verified')
            rec={'status':'success','filename':name,'bytes':8,'sha256':hashlib.sha256(b'verified').hexdigest()}
            self.assertEqual(ns['registered_backup'](rec,downloads),name)
            self.assertIsNone(ns['registered_backup'](dict(rec,filename='../outside.tar'),downloads))
            archive.write_bytes(b'changed!')
            self.assertIsNone(ns['registered_backup'](rec,downloads))

class PublicationTests(unittest.TestCase):
    def test_tail_mismatch_rejects_publication(self):
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('verify_download')), 'complete HTTP verification is missing')
        with tempfile.TemporaryDirectory() as td:
            p=pathlib.Path(td)/'archive';p.write_bytes(b'A'*1024+b'Z'*1024)
            calls=[]
            def request(url,auth=False,headers=None,method='GET'):
                calls.append((auth,headers,method))
                if not auth:return 401,{},b''
                if method=='HEAD':return 200,{'Content-Length':'2048'},b''
                start,end=map(int,headers['Range'].removeprefix('bytes=').split('-'))
                data=p.read_bytes()[start:end+1]
                if start: data=b'X'*len(data)
                return 206,{'Content-Range':f'bytes {start}-{end}/2048'},data
            with self.assertRaisesRegex(RuntimeError,'bytes differ'):
                ns['verify_download'](p,'http://fixture',request)
            self.assertTrue(any(c[2]=='HEAD' for c in calls))

class EnvironmentTests(unittest.TestCase):
    def test_noninteractive_path_resolves_npm(self):
        import os
        import subprocess
        tree=ast.parse((HERE/'backup.py').read_text())
        nodes=[]
        for n in tree.body:
            if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='ENV' for t in n.targets):nodes.append(n)
            elif isinstance(n,ast.Expr) and isinstance(n.value,ast.Call) and isinstance(n.value.func,ast.Attribute) and isinstance(n.value.func.value,ast.Name) and n.value.func.value.id=='ENV':nodes.append(n)
            elif isinstance(n,ast.Assign) and any(isinstance(t,ast.Subscript) and isinstance(t.value,ast.Name) and t.value.id=='ENV' for t in n.targets):nodes.append(n)
        # Test PATH assembly without depending on a VPS-only Node installation.
        with tempfile.TemporaryDirectory() as td:
            binary=pathlib.Path(td)/'kod96-path-probe'
            binary.write_text('#!/bin/sh\nprintf "fixture-ok\\n"\n');binary.chmod(0o700)
            inherited=td+':/usr/bin:/bin'
            with patch.dict(os.environ,{'PATH':inherited},clear=True):
                ns={'os':os};exec(compile(ast.Module(body=nodes,type_ignores=[]),'backup-env','exec'),ns)
            paths=ns['ENV']['PATH'].split(':')
            self.assertEqual(paths[:3],['/root/.local/bin',
                '/root/.hermes/tools/npm-12.0.2-linux-x64/bin',
                '/root/.hermes/tools/node-26.7.0-linux-x64/bin'])
            self.assertTrue(ns['ENV']['PATH'].endswith(inherited))
            result=subprocess.run(['kod96-path-probe'],env=ns['ENV'],capture_output=True,timeout=5)
            self.assertEqual(result.returncode,0)
            self.assertEqual(result.stdout,b'fixture-ok\n')

class TarTests(unittest.TestCase):
    def test_excluded_filename_with_glob_is_literal(self):
        import os
        import subprocess
        import tarfile
        tree=ast.parse((HERE/'backup.py').read_text())
        node=next(n for n in ast.walk(tree) if isinstance(n,ast.Assign) and isinstance(n.value,ast.Call)
                  and isinstance(n.value.func,ast.Attribute) and n.value.func.attr=='run'
                  and n.value.args and isinstance(n.value.args[0],ast.BinOp)
                  and isinstance(n.value.args[0].left,ast.BinOp)
                  and isinstance(n.value.args[0].left.left,ast.List)
                  and n.value.args[0].left.left.elts[0].value=='tar')
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)/'source';root.mkdir()
            (root/'notes*.txt').write_text('excluded');(root/'notes1.txt').write_text('included')
            archive=pathlib.Path(td)/'fixture.tar.zst'
            with (pathlib.Path(td)/'stderr').open('wb') as e:
                ns={'sp':subprocess,'ENV':os.environ.copy(),'archive':archive,'root':str(root),'opts':['--exclude=./notes*.txt'],'e':e}
                exec(compile(ast.Module(body=[node],type_ignores=[]),'tar-fixture','exec'),ns)
            self.assertEqual(ns['r'].returncode,0)
            raw=subprocess.check_output(['zstd','-dc',str(archive)])
            import io
            with tarfile.open(fileobj=io.BytesIO(raw)) as tf: names=tf.getnames()
            self.assertIn('./notes1.txt',names)
            self.assertNotIn('./notes*.txt',names)

class BackupIntegrationTests(unittest.TestCase):
    def test_main_pause_validates_before_sync_and_uses_service_cgroups(self):
        tree=ast.parse((HERE/'backup.py').read_text());body=next(n.body for n in tree.body if isinstance(n,ast.Try))
        start=next(i for i,n in enumerate(body) if isinstance(n,ast.For) and "hermes-webui.service" in ast.unparse(n.iter))
        end=next(i for i,n in enumerate(body[start:],start) if isinstance(n,ast.Expr) and "Writers quiesced" in ast.unparse(n))
        calls=[]
        def ctl(args,**kw):
            calls.append(('ctl',args))
            return types.SimpleNamespace(returncode=0,stdout=('/system.slice/'+args[1]+'\n').encode())
        ns={'state':{'frozen':[],'user_frozen':['hermes-gateway.service']},'STATE':HERE/'fixture-unused',
            'ctl':ctl,'save':lambda *a:None,'run':lambda a:calls.append(('run',a)),
            'note':lambda *a:None,'pause_unmanaged_hermes':lambda *a:calls.append(('pause',a)),
            'validate_quiescence':lambda *a:calls.append(('validate',a))}
        exec(compile(ast.Module(body=body[start:end+1],type_ignores=[]),'quiesce-main','exec'),ns)
        kinds=[c[0] for c in calls]
        self.assertIn('pause',kinds,'main backup never pauses unmanaged Hermes writers')
        self.assertLess(kinds.index('pause'),kinds.index('validate'))
        self.assertLess(kinds.index('validate'),kinds.index('run'))
        groups=next(c[1][1] for c in calls if c[0]=='pause')
        self.assertIn('/system.slice/hermes-webui.service',groups)
        self.assertIn('/system.slice/hermes-gateway.service',groups)
        self.assertFalse(any('session-' in g for g in groups))

    def test_main_sqlite_loop_uses_scratch_helper_not_live_sqlite_connection(self):
        ns=load_backup_functions();tree=ast.parse((HERE/'backup.py').read_text())
        body=next(n.body for n in tree.body if isinstance(n,ast.Try))
        loop=next(n for n in body if isinstance(n,ast.For) and 'SQLite format 3' in ast.unparse(n))
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);source=root/'live.db';source.write_bytes(b'SQLite format 3\x00')
            stage=root/'stage';stage.mkdir();dbdir=stage/'sqlite-native';dbdir.mkdir();copied=[]
            ns.update(expected={td:['live.db']},stage=stage,dbdir=dbdir,dbreport=[],
                      sqlite_native_copy=lambda *a:copied.append(a) or ['ok'])
            with patch.object(ns['sqlite3'],'connect',side_effect=AssertionError('main loop opened live SQLite')):
                exec(compile(ast.Module(body=[loop],type_ignores=[]),'sqlite-main','exec'),ns)
            self.assertEqual(copied[0][0],source)
            self.assertEqual(copied[0][2],stage)
            self.assertEqual(ns['dbreport'][0]['integrity_check'],['ok'])

    def test_each_filesystem_archive_has_quiescence_guard(self):
        tree=ast.parse((HERE/'backup.py').read_text());body=next(n.body for n in tree.body if isinstance(n,ast.Try))
        loop=next(n for n in body if isinstance(n,ast.For) and isinstance(n.target,ast.Name) and n.target.id=='root' and ast.unparse(n.iter)=='roots')
        self.assertTrue(isinstance(loop.body[0],ast.Expr) and ast.unparse(loop.body[0]).startswith('validate_quiescence('),
                        'filesystem archive is not guarded by observed quiescence')

    def test_recover_cli_has_all_dependencies_defined_before_execution(self):
        tree=ast.parse((HERE/'backup.py').read_text())
        index=next(i for i,n in enumerate(tree.body) if isinstance(n,ast.If) and 'sys.argv' in ast.unparse(n.test))
        functions=[n for n in tree.body[:index] if isinstance(n,(ast.Import,ast.ImportFrom,ast.FunctionDef))]
        ns={};exec(compile(ast.Module(body=functions,type_ignores=[]),'recover-defined-functions','exec'),ns)
        with tempfile.TemporaryDirectory() as td:
            ns['STATE']=pathlib.Path(td)/'recovery.json';ns['STATE'].write_text('{}')
            self.assertEqual(ns['recover']()['recovery_errors'],[])

class QuiescenceValidationTests(unittest.TestCase):
    def test_service_freeze_requires_observed_frozen_state(self):
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('validate_quiescence')), 'archive freeze validation is missing')
        ns['ctl']=lambda *a,**kw:types.SimpleNamespace(returncode=0,stdout=b'running\n')
        ns['discover_hermes_writers']=lambda *a:[]
        with self.assertRaisesRegex(RuntimeError,'not frozen'):
            ns['validate_quiescence']({'frozen':['hermes-webui.service']})
        ns['ctl']=lambda *a,**kw:types.SimpleNamespace(returncode=0,stdout=b'frozen\n')
        ns['validate_quiescence']({'frozen':['hermes-webui.service']})

    def test_new_writer_after_pause_is_rejected_before_archive(self):
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('validate_quiescence')), 'archive freeze validation is missing')
        record={'pid':999,'starttime':'123','boot_id':'fixture'}
        ns['discover_hermes_writers']=lambda *a:[record]
        with self.assertRaisesRegex(RuntimeError,'Untracked Hermes writer'):
            ns['validate_quiescence']({})

class ProcessSignalTests(unittest.TestCase):
    def fixture_child(self,ns,root):
        import subprocess,sys
        script=root/'hermes';database=root/'state.db'
        script.write_text("import sys,time,threading\nf=open(sys.argv[2],'ab')\nthreading.Thread(target=lambda:time.sleep(60),daemon=True).start()\nprint('ready',flush=True)\ntime.sleep(60)\n")
        child=subprocess.Popen([sys.executable,str(script),'serve',str(database)],stdout=subprocess.PIPE,text=True)
        self.assertEqual(child.stdout.readline().strip(),'ready')
        record=ns['process_snapshot'](child.pid)
        record.update(cmdline=[sys.executable,str(script),'serve'],databases=[str(database)],cgroups=['/fixture'])
        ns.update(STATE=root/'recovery.json',discover_hermes_writers=lambda *a:[record])
        def cleanup():
            import os,signal
            if child.poll() is None:os.kill(child.pid,signal.SIGCONT);child.terminate()
            child.communicate(timeout=5)
        self.addCleanup(cleanup)
        return child,record

    def test_pre_stopped_child_is_never_resumed(self):
        import os,signal
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            child,record=self.fixture_child(ns,pathlib.Path(td))
            os.kill(child.pid,signal.SIGSTOP);ns['wait_process_state'](record,True)
            state={}
            with patch.object(signal,'pidfd_send_signal',side_effect=AssertionError('pre-stopped process was signalled')):
                ns['pause_unmanaged_hermes'](state)
                result=ns['recover']()
            self.assertTrue(state['unmanaged_hermes'][0]['pre_stopped'])
            self.assertFalse(state['unmanaged_hermes'][0]['resume_required'])
            self.assertEqual(ns['process_snapshot'](child.pid)['state'],'T')
            self.assertEqual(result['recovery_errors'],[])

    def test_reused_pid_or_different_boot_identity_is_not_signalled(self):
        import signal
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            child,record=self.fixture_child(ns,pathlib.Path(td))
            for key,value in [('starttime',str(int(record['starttime'])+1)),('boot_id','previous-boot')]:
                stale=dict(record,**{key:value},resume_required=True,resumed=False)
                ns['save'](ns['STATE'],{'unmanaged_hermes':[stale]})
                with patch.object(signal,'pidfd_send_signal',side_effect=AssertionError('reused identity signalled')):
                    self.assertIsNone(ns['identity_pidfd'](stale))
                    result=ns['recover']()
                self.assertEqual(result['recovery_errors'],[])
                self.assertTrue(result['unmanaged_hermes'][0]['exited'])
            self.assertNotEqual(ns['process_snapshot'](child.pid)['state'],'T')

    def test_save_failure_prevents_stop_signal(self):
        import signal
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            child,record=self.fixture_child(ns,pathlib.Path(td))
            ns['save']=lambda *a:(_ for _ in ()).throw(OSError('fixture disk failure'))
            with patch.object(signal,'pidfd_send_signal',side_effect=AssertionError('unpersisted SIGSTOP')):
                with self.assertRaisesRegex(OSError,'disk failure'):ns['pause_unmanaged_hermes']({})
            self.assertNotEqual(ns['process_snapshot'](child.pid)['state'],'T')

    def test_successful_sigcont_without_observed_resume_is_failure(self):
        import signal
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            child,record=self.fixture_child(ns,pathlib.Path(td));state={}
            ns['pause_unmanaged_hermes'](state)
            wait=ns['wait_process_state']
            ns['wait_process_state']=lambda r,stopped,**kw:wait(r,stopped,timeout=0.05)
            with patch.object(signal,'pidfd_send_signal',return_value=None):result=ns['recover']()
            self.assertFalse(result['recovery_complete'])
            self.assertIn('state verification timed out',result['recovery_errors'][0])
            self.assertFalse(result['unmanaged_hermes'][0]['resumed'])
            self.assertEqual(ns['process_snapshot'](child.pid)['state'],'T')
            self.assertEqual(ns['recover']()['recovery_errors'],[])
            self.assertNotEqual(ns['process_snapshot'](child.pid)['state'],'T')

    def test_pause_persists_identity_before_signal_and_recovery_verifies_real_child(self):
        import os, signal, subprocess, sys
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('pause_unmanaged_hermes')), 'unmanaged Hermes pause is missing')
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);script=root/'hermes';database=root/'state.db'
            script.write_text("import sys,time\nf=open(sys.argv[2],'ab')\nprint('ready',flush=True)\ntime.sleep(60)\n")
            child=subprocess.Popen([sys.executable,str(script),'serve',str(database)],stdout=subprocess.PIPE,text=True)
            try:
                self.assertEqual(child.stdout.readline().strip(),'ready')
                record=ns['process_snapshot'](child.pid)
                record.update(cmdline=[sys.executable,str(script),'serve'],databases=[str(database)],cgroups=['/fixture'])
                ns.update(STATE=root/'recovery.json',discover_hermes_writers=lambda *a:[record])
                state={};send=signal.pidfd_send_signal;signals=[]
                def checked(fd,sig,*args):
                    saved=json.loads(ns['STATE'].read_text())['unmanaged_hermes'][0]
                    self.assertEqual(saved['pid'],child.pid)
                    self.assertEqual(saved['starttime'],record['starttime'])
                    self.assertTrue(saved['resume_required'])
                    signals.append(sig);return send(fd,sig,*args)
                with patch.object(signal,'pidfd_send_signal',side_effect=checked):
                    ns['pause_unmanaged_hermes'](state)
                self.assertEqual(signals,[signal.SIGSTOP])
                self.assertEqual(ns['process_snapshot'](child.pid)['state'],'T')
                result=ns['recover']()
                self.assertEqual(result['recovery_errors'],[])
                self.assertTrue(result['recovery_complete'])
                self.assertNotEqual(ns['process_snapshot'](child.pid)['state'],'T')
                self.assertTrue(result['unmanaged_hermes'][0]['resumed'])
            finally:
                os.kill(child.pid,signal.SIGCONT);child.terminate();child.communicate(timeout=5)

class ProcessDiscoveryTests(unittest.TestCase):
    def test_isolated_python_launcher_is_recognized_not_a_substring_decoy(self):
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            proc=pathlib.Path(td);(proc/'sys/kernel/random').mkdir(parents=True)
            (proc/'sys/kernel/random/boot_id').write_text('fixture-boot')
            for pid,code in [(201,'import hermes_bootstrap\nfrom hermes_cli.main import main\nmain()'),
                             (202,"print('from hermes_cli.main import main')")]:
                p=proc/str(pid);(p/'fd').mkdir(parents=True)
                (p/'stat').write_text(f'{pid} (python) S '+' '.join(['0']*18+['12345']+['0']*5))
                (p/'cmdline').write_bytes(b'\x00'.join(x.encode() for x in ['/runtime/bin/python3','-I','-c',code,'serve','--isolated'])+b'\x00')
                (p/'cgroup').write_text('0::/user.slice/session-169.scope\n')
                (p/'fd/3').symlink_to('/root/.hermes/state.db')
            self.assertEqual([r['pid'] for r in ns['discover_hermes_writers']((),proc)],[201])

    def test_discovery_requires_hermes_runtime_and_database_fd_excludes_controlled_and_self(self):
        import os
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('discover_hermes_writers')), 'unmanaged Hermes discovery is missing')
        with tempfile.TemporaryDirectory() as td:
            proc=pathlib.Path(td);(proc/'sys/kernel/random').mkdir(parents=True)
            (proc/'sys/kernel/random/boot_id').write_text('fixture-boot')
            def process(pid,args,fd='/root/.hermes/state.db',group='/user.slice/session-169.scope',state='S'):
                p=proc/str(pid);(p/'fd').mkdir(parents=True)
                (p/'stat').write_text(f'{pid} (name with ) spaces) {state} '+' '.join(['0']*18+['12345']+['0']*5))
                (p/'cmdline').write_bytes(b'\x00'.join(x.encode() for x in args)+b'\x00')
                (p/'cgroup').write_text('0::'+group+'\n')
                if fd:(p/'fd/3').symlink_to(fd)
            process(101,['/root/.local/bin/hermes','serve','--isolated'])
            process(102,['/usr/bin/sshd','hermes','serve'])
            process(103,['/root/.local/bin/hermes','serve'],fd=None)
            process(104,['/root/.local/bin/hermes','gateway'],group='/system.slice/hermes-webui.service/child')
            process(os.getpid(),['/root/.local/bin/hermes','serve'])
            process(105,['/usr/bin/python3','-m','hermes_cli.main','serve'],fd='/root/.hermes/profiles/kody/state.db-wal')
            found=ns['discover_hermes_writers'](['/system.slice/hermes-webui.service'],proc)
            self.assertEqual([p['pid'] for p in found],[101,105])
            self.assertEqual(found[0]['starttime'],'12345')
            self.assertEqual(found[0]['boot_id'],'fixture-boot')
            self.assertEqual(found[0]['databases'],['/root/.hermes/state.db'])

class SQLiteCopyTests(unittest.TestCase):
    def test_real_paused_wal_writer_discovery_copy_and_recovery(self):
        import sqlite3,os,signal,subprocess,sys,hashlib
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);source=root/'state.db';stage=root/'stage';stage.mkdir()
            script=root/'hermes'
            script.write_text("import sqlite3,sys,time\nc=sqlite3.connect(sys.argv[2])\nc.execute('PRAGMA journal_mode=WAL')\nc.execute('PRAGMA wal_autocheckpoint=0')\nc.execute('CREATE TABLE rows (value TEXT)')\nc.execute(\"INSERT INTO rows VALUES ('committed WAL row')\")\nc.commit()\nprint('ready',flush=True)\ntime.sleep(60)\n")
            child=subprocess.Popen([sys.executable,str(script),'serve',str(source)],stdout=subprocess.PIPE,text=True)
            try:
                self.assertEqual(child.stdout.readline().strip(),'ready')
                discover=ns['discover_hermes_writers']
                # Real /proc detection, filtered to our harmless child before ANY signalling.
                ns['discover_hermes_writers']=lambda *a:[r for r in discover(*a) if r['pid']==child.pid]
                found=ns['discover_hermes_writers']()
                self.assertEqual([r['pid'] for r in found],[child.pid])
                ns['STATE']=root/'recovery.json';state={}
                ns['pause_unmanaged_hermes'](state);ns['validate_quiescence'](state)
                originals=[source,pathlib.Path(str(source)+'-wal'),pathlib.Path(str(source)+'-shm')]
                def identity(p):
                    s=p.stat();return (s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns,hashlib.sha256(p.read_bytes()).hexdigest())
                before={p:identity(p) for p in originals}
                dest=stage/'native.sqlite'
                self.assertEqual(ns['sqlite_native_copy'](source,dest,stage),['ok'])
                self.assertEqual({p:identity(p) for p in originals},before)
                out=sqlite3.connect(dest)
                try:self.assertEqual(out.execute('SELECT * FROM rows').fetchall(),[('committed WAL row',)])
                finally:out.close()
                self.assertEqual([p.name for p in stage.iterdir()],['native.sqlite'])
                ns['validate_quiescence'](state)
                self.assertEqual(ns['recover']()['recovery_errors'],[])
                self.assertNotEqual(ns['process_snapshot'](child.pid)['state'],'T')
            finally:
                if child.poll() is None:os.kill(child.pid,signal.SIGCONT);child.terminate()
                child.communicate(timeout=5)

    def test_native_copy_includes_wal_without_opening_or_changing_originals(self):
        import sqlite3
        import hashlib
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('sqlite_native_copy')), 'scratch-only SQLite copy is missing')
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);source=root/'live.db';stage=root/'stage';stage.mkdir()
            writer=sqlite3.connect(source)
            try:
                writer.execute('PRAGMA journal_mode=WAL')
                writer.execute('PRAGMA wal_autocheckpoint=0')
                writer.execute('CREATE TABLE rows (value TEXT)');writer.commit()
                writer.execute("INSERT INTO rows VALUES ('committed WAL row')");writer.commit()
                files=[source,pathlib.Path(str(source)+'-wal'),pathlib.Path(str(source)+'-shm')]
                def identity(p):
                    s=p.stat();return (s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,hashlib.sha256(p.read_bytes()).hexdigest())
                before={p:identity(p) for p in files}
                connect=sqlite3.connect;opened=[]
                def guarded(db,*args,**kwargs):
                    opened.append(str(db))
                    self.assertNotIn(str(source),str(db), 'SQLite opened original instead of scratch copy')
                    return connect(db,*args,**kwargs)
                dest=stage/'native.sqlite'
                with patch.object(sqlite3,'connect',side_effect=guarded):
                    checks=ns['sqlite_native_copy'](source,dest,stage)
                self.assertEqual(checks,['ok'])
                out=connect(dest)
                try:self.assertEqual(out.execute('SELECT * FROM rows').fetchall(),[('committed WAL row',)])
                finally:out.close()
                self.assertEqual({p:identity(p) for p in files},before)
                self.assertEqual(sorted(p.name for p in stage.iterdir()),['native.sqlite'])
                self.assertTrue(opened)
            finally:writer.close()



class SpacePreflightModeTests(unittest.TestCase):
    def test_mode_is_read_only_and_uses_shared_space_measurement(self):
        import contextlib, io, sys
        tree=ast.parse((HERE/'backup.py').read_text())
        guard=next((n for n in tree.body if isinstance(n,ast.If) and
                    "sys.argv[1] == 'space-preflight'" in ast.unparse(n.test)),None)
        self.assertIsNotNone(guard, 'read-only space-preflight dispatch missing')
        lock=next(n for n in tree.body if isinstance(n,ast.Assign) and "open(WF / 'lock', 'w')" in ast.unparse(n))
        self.assertLess(tree.body.index(guard),tree.body.index(lock))
        main=next(n for n in tree.body if isinstance(n,ast.Try))
        self.assertIn('measure_space(mount_plan)',ast.unparse(main))
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            base=pathlib.Path(td)/'backup-base';base.mkdir()
            (base/'preserved.tar').write_bytes(b'old backup')
            source=pathlib.Path(td)/'source';source.mkdir()
            (source/'data').write_bytes(b'x'*8192)
            (source/'sparse').write_bytes(b'')
            with (source/'sparse').open('r+b') as f:f.truncate(1024*1024)
            import os
            os.link(source/'data',source/'hardlink')
            scanner=ns['scan_manifest']; scans=[];commands=[]
            def fixture_scan(roots,exclusions):
                self.assertEqual(roots,['/','/boot','/boot/efi'])
                self.assertEqual(exclusions['workflow_directory'],str(base))
                scans.append(exclusions)
                return scanner([str(source)],exclusions)
            mounts=[{'target':p,'fstype':'ext4','options':'rw'} for p in ('/','/boot','/boot/efi')]
            info={'DockerRootDir':'/var/lib/docker','Driver':'overlayfs','DriverStatus':[['driver-type','io.containerd.snapshotter.v1']]}
            replies={('findmnt','-J','-l','-o','TARGET,SOURCE,FSTYPE,OPTIONS'):json.dumps({'filesystems':mounts}).encode(),
                     ('docker','ps','-aq','--no-trunc'):b'',('docker','volume','ls','-q'):b'',
                     ('docker','info','--format','{{json .}}'):json.dumps(info).encode()}
            def fixture_run(args,**kw):
                commands.append(args)
                return types.SimpleNamespace(stdout=replies[tuple(args)]) # any mutating command fails
            ns.update(BASE=base,WF=base/'workflow',run=fixture_run,scan_manifest=fixture_scan,
                      running_containerd_root=lambda:'/var/lib/containerd')
            def snapshot():
                return {str(p.relative_to(base)):(p.stat().st_mode,p.stat().st_mtime_ns,p.read_bytes() if p.is_file() else None)
                        for p in [base,*base.rglob('*')]}
            before=snapshot()
            prefix=tree.body[:tree.body.index(guard)+1]
            recovery_guard=next(n for n in prefix if isinstance(n,ast.If) and "sys.argv[1] == 'recover'" in ast.unparse(n.test))
            overrides={key:ns[key] for key in ('BASE','WF','run','scan_manifest','running_containerd_root')}
            prefix.insert(prefix.index(recovery_guard),ast.parse('fixture_setup(globals())').body[0])
            mode_code=compile(ast.fix_missing_locations(ast.Module(body=prefix,type_ignores=[])),'preflight-mode','exec')
            def fixture_setup(scope):scope.update(overrides)
            ns['fixture_setup']=fixture_setup
            occupied=sum(p.stat().st_blocks*512 for p in (source,source/'data',source/'sparse'))
            for free,code in [(occupied,0),(occupied-1,10)]:
                output=io.StringIO()
                with patch.object(sys,'argv',['backup.py','space-preflight']), patch.object(ns['shutil'],'disk_usage',return_value=types.SimpleNamespace(free=free)),contextlib.redirect_stdout(output):
                    with self.assertRaises(SystemExit) as stopped:
                        exec(mode_code,ns)
                self.assertEqual(stopped.exception.code,code)
                expected = ns['space_report'](occupied, free, base / 'metadata')
                actual = json.loads(output.getvalue())
                self.assertEqual({key: actual[key] for key in expected}, expected)
                self.assertEqual(actual['occupied_basis'], 'manifest-blocks')
                self.assertGreaterEqual(actual['timings_seconds']['total'], 0)
                self.assertEqual(expected['basis'], 'occupied-fallback')
                self.assertEqual(snapshot(),before)
                self.assertFalse((base/'workflow').exists())
            overrides['run']=lambda *a,**kw:(_ for _ in ()).throw(RuntimeError('fixture failure'))
            output=io.StringIO()
            with patch.object(sys,'argv',['backup.py','space-preflight']),contextlib.redirect_stdout(output):
                with self.assertRaises(SystemExit) as stopped:
                    exec(mode_code,ns)
            self.assertEqual(stopped.exception.code,1)
            self.assertEqual(json.loads(output.getvalue())['error'],'fixture failure')
            self.assertEqual(snapshot(),before)
            self.assertEqual(len(scans),2)



class InvalidSQLiteRegressionTests(unittest.TestCase):
    def run_sqlite_loop(self, root, members):
        ns=load_backup_functions()
        tree=ast.parse((HERE/'backup.py').read_text())
        body=next(n.body for n in tree.body if isinstance(n,ast.Try))
        loop=next(n for n in body if isinstance(n,ast.For) and 'SQLite format 3' in ast.unparse(n))
        stage=root/'stage';stage.mkdir();dbdir=stage/'sqlite-native';dbdir.mkdir()
        notes=[];expected={str(root):members.copy()}
        ns.update(expected=expected,stage=stage,dbdir=dbdir,dbreport=[],sqlite_warnings=[],note=notes.append)
        exec(compile(ast.Module(body=[loop],type_ignores=[]),'sqlite-main','exec'),ns)
        return ns,notes

    def test_header_only_is_warned_and_preserved_in_plain_tar(self):
        import tarfile
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);source=root/'live.db';payload=b'SQLite format 3\x00'
            source.write_bytes(payload)
            before=(source.stat().st_ino,source.stat().st_size,source.stat().st_mtime_ns,source.read_bytes())
            ns,notes=self.run_sqlite_loop(root,['live.db'])
            warning=str(source)+': header-only/invalid SQLite file; included as plain file'
            self.assertEqual(notes,['WARNING '+warning])
            self.assertEqual(ns['sqlite_warnings'],[warning])
            self.assertEqual(ns['dbreport'],[{'source':str(source),'status':'plain-file','warning':warning}])
            self.assertEqual(list(ns['dbdir'].iterdir()),[])
            self.assertEqual(ns['expected'],{td:['live.db']})
            archive=root/'filesystem.tar'
            with tarfile.open(archive,'w') as tf:
                for base,members in ns['expected'].items():
                    for rel in members:tf.add(pathlib.Path(base)/rel,arcname=rel)
            with tarfile.open(archive) as tf:self.assertEqual(tf.extractfile('live.db').read(),payload)
            self.assertEqual((source.stat().st_ino,source.stat().st_size,source.stat().st_mtime_ns,source.read_bytes()),before)
            text=(HERE/'backup.py').read_text()
            self.assertIn('warnings.extend(sqlite_warnings)',text)
            self.assertIn("'sqlite_native_count':sum(r.get('integrity_check')==['ok'] for r in dbreport)",text)

    def test_invalid_nonempty_sqlite_is_plain_and_valid_db_still_native(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            invalid=root/'invalid.db';invalid.write_bytes(b'SQLite format 3\x00'+b'not a database'*20)
            valid=root/'valid.db'
            with sqlite3.connect(valid) as db:
                db.execute('CREATE TABLE data(value)');db.execute('INSERT INTO data VALUES (42)')
            ns,notes=self.run_sqlite_loop(root,['invalid.db','valid.db'])
            self.assertEqual(len(notes),1)
            records=ns['dbreport'];self.assertEqual(records[0]['status'],'plain-file')
            self.assertNotIn('integrity_check',records[0]);self.assertNotIn('backup',records[0])
            self.assertEqual(records[1]['integrity_check'],['ok'])
            dest=ns['stage']/records[1]['backup']
            self.assertEqual(list(ns['dbdir'].iterdir()),[dest])
            with sqlite3.connect(dest) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(),[('ok',)])
                self.assertEqual(db.execute('SELECT value FROM data').fetchall(),[(42,)])
            self.assertEqual(sum(r.get('integrity_check')==['ok'] for r in records),1)

    def test_destination_notadb_and_source_io_errors_still_fail(self):
        import sqlite3
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);stage=root/'stage';stage.mkdir();source=root/'valid.db';dest=stage/'native.sqlite'
            with sqlite3.connect(source) as db:db.execute('CREATE TABLE data(value)')
            dest.write_bytes(b'invalid destination')
            with self.assertRaisesRegex(sqlite3.DatabaseError,'file is not a database'):
                ns['sqlite_native_copy'](source,dest,stage)
            self.assertEqual(dest.read_bytes(),b'invalid destination')
            original_open=ns['os'].open
            def guarded_open(path,*args,**kwargs):
                if pathlib.Path(path)==source:raise PermissionError('read denied')
                return original_open(path,*args,**kwargs)
            with patch.object(ns['os'],'open',side_effect=guarded_open):
                with self.assertRaisesRegex(PermissionError,'read denied'):
                    ns['sqlite_native_copy'](source,dest,stage)
            self.assertEqual(dest.read_bytes(),b'invalid destination')
            with self.assertRaises((IsADirectoryError,RuntimeError)):
                ns['sqlite_native_copy'](root,dest,stage)

    def test_integrity_failure_and_other_backup_errors_still_fail(self):
        import sqlite3
        ns=load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);source=root/'live.db';source.write_bytes(b'SQLite format 3\x00');dest=root/'native.sqlite'
            src=types.SimpleNamespace(backup=lambda out:None,close=lambda:None)
            out=types.SimpleNamespace(execute=lambda sql:[('bad integrity',)],close=lambda:None)
            with patch.object(ns['sqlite3'],'connect',side_effect=[src,out]):
                with self.assertRaisesRegex(RuntimeError,'SQLite integrity check failed'):
                    ns['sqlite_native_copy'](source,dest,root)
            def fail(out):raise sqlite3.OperationalError('disk I/O error')
            src.backup=fail
            with patch.object(ns['sqlite3'],'connect',side_effect=[src,out]):
                with self.assertRaisesRegex(sqlite3.OperationalError,'disk I/O error'):
                    ns['sqlite_native_copy'](source,dest,root)

class PackagingLockTests(unittest.TestCase):
    def fixture(self, root, wait='0.1'):
        import os
        ns=load_backup_functions()
        self.assertTrue(callable(ns.get('acquire_packaging_lock')), 'packaging lock missing')
        return ns,patch.dict(os.environ,{'VPS_BACKUP_PACKAGING_LOCK':str(root/'packaging.lock'),
                                       'VPS_BACKUP_PACKAGING_WAIT_SECONDS':wait})

    def test_waits_for_shared_job_then_excludes_jobs_until_release_and_reacquires(self):
        import fcntl,time,threading
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,env=self.fixture(root,'2');events=[]
            with env:
                shared=(root/'packaging.lock').open('w');(root/'packaging.lock').chmod(0o600)
                fcntl.flock(shared,fcntl.LOCK_SH)
                timer=threading.Timer(0.15,shared.close);timer.start()
                started=time.monotonic();handle=ns['acquire_packaging_lock'](events.append)
                timer.join();self.assertGreaterEqual(time.monotonic()-started,0.12)
                with (root/'packaging.lock').open() as job:
                    with self.assertRaises(BlockingIOError):fcntl.flock(job,fcntl.LOCK_SH|fcntl.LOCK_NB)
                ns['release_packaging_lock'](handle,events.append)
                handle=ns['acquire_packaging_lock'](events.append)
                ns['release_packaging_lock'](handle,events.append)
                ns['release_packaging_lock'](handle,events.append)
                self.assertEqual(sum('Released' in x for x in events),2)
                self.assertEqual((root/'packaging.lock').stat().st_mode & 0o777,0o600)

    def test_timeout_happens_before_staging_or_state_change(self):
        import fcntl
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,env=self.fixture(root);notes=[]
            ns.update(BASE=root,WF=root,note=notes.append)
            (root/'recovery.json').write_text('{"recovery_complete": true}')
            tree=ast.parse((HERE/'backup.py').read_text());names={'lock','packaging_lock','stamp'}
            # Execute only real lock/stage setup, never backup operations.
            setup=[n for n in tree.body if isinstance(n,ast.Assign) and any(
                isinstance(x,ast.Name) and x.id in names for t in n.targets for x in ast.walk(t))]
            self.assertEqual(len(setup),3)
            with (root/'packaging.lock').open('w') as shared,env:
                (root/'packaging.lock').chmod(0o600);fcntl.flock(shared,fcntl.LOCK_SH)
                try:
                    with self.assertRaises(TimeoutError):exec(compile(ast.Module(setup,[]),'setup','exec'),ns)
                finally:
                    if 'lock' in ns:ns['lock'].close()
            self.assertFalse(list(root.glob('staging-*')))
            self.assertEqual((root/'recovery.json').read_text(),'{"recovery_complete": true}')
            self.assertTrue(any('timeout' in x for x in notes))

    def test_killed_fixture_holder_releases_and_insecure_paths_fail_closed(self):
        import os,subprocess,sys
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,env=self.fixture(root,'1')
            code="import os,fcntl,sys,time;f=os.open(sys.argv[1],os.O_CREAT|os.O_RDWR,0o600);fcntl.flock(f,fcntl.LOCK_SH);print('ready',flush=True);time.sleep(60)"
            child=subprocess.Popen([sys.executable,'-c',code,str(root/'packaging.lock')],stdout=subprocess.PIPE,text=True)
            try:
                self.assertEqual(child.stdout.readline().strip(),'ready');child.kill();child.wait(timeout=3)
                with env:
                    handle=ns['acquire_packaging_lock'](lambda _:None)
                    ns['release_packaging_lock'](handle,lambda _:None)
                    (root/'packaging.lock').chmod(0o644)
                    with self.assertRaisesRegex(RuntimeError,'0600'):ns['acquire_packaging_lock'](lambda _:None)
                link=root/'link';link.symlink_to(root/'packaging.lock')
                with patch.dict(os.environ,{'VPS_BACKUP_PACKAGING_LOCK':str(link)}):
                    with self.assertRaises(OSError):ns['acquire_packaging_lock'](lambda _:None)
            finally:
                if child.poll() is None:child.kill();child.wait(timeout=3)
                child.stdout.close()

    def test_preflight_and_recover_dispatch_do_not_take_packaging_lock(self):
        import sys
        from unittest.mock import Mock
        with tempfile.TemporaryDirectory() as td:
            ns=load_backup_functions();ns['WF']=pathlib.Path(td)
            ns['space_preflight']=lambda:{'sufficient':True};ns['recover']=lambda:{}
            ns['acquire_packaging_lock']=Mock(side_effect=AssertionError('must not lock'))
            tree=ast.parse((HERE/'backup.py').read_text())
            for mode in ('space-preflight','recover'):
                branch=next(n for n in tree.body if isinstance(n,ast.If) and repr(mode) in ast.unparse(n.test))
                with patch.object(sys,'argv',['backup.py',mode]),self.assertRaises(SystemExit) as result:
                    exec(compile(ast.Module([branch],[]),'dispatch','exec'),ns)
                self.assertEqual(result.exception.code,0)
            ns['acquire_packaging_lock'].assert_not_called()

    def test_archive_completion_and_failure_release_lock(self):
        tree=ast.parse((HERE/'backup.py').read_text());body=next(n for n in tree.body if isinstance(n,ast.Try))
        self.assertTrue(body.finalbody,'failure paths must release the packaging lock')
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,env=self.fixture(root)
            with env:
                handle=ns['acquire_packaging_lock'](lambda _:None);ns.update(packaging_lock=handle,note=lambda _:None)
                exec(compile(ast.Module(body.finalbody,[]),'finally','exec'),ns);self.assertTrue(handle.closed)
        release=next(i for i,n in enumerate(body.body) if 'release_packaging_lock(' in ast.unparse(n))
        archive_loop=next(i for i,n in enumerate(body.body) if isinstance(n,ast.For) and ast.unparse(n.target)=='root' and 'archive=stage' in ast.unparse(n).replace(' ',''))
        recovery=next(i for i,n in enumerate(body.body) if 'recovery = recover()' in ast.unparse(n))
        self.assertLess(archive_loop,release);self.assertLess(release,recovery)

class RebuildableExclusionTests(unittest.TestCase):
    def fixture(self,root):
        ns=load_backup_functions();ns['note']=lambda _:None
        return ns,{'mounts':[],'workflow_directory':str(root/'backup-output'),
                   'previous_backup_archives':[],'runtime_sockets':[]}

    def git(self,path,*args):
        import subprocess
        return subprocess.run(['git','-C',str(path),*args],capture_output=True,check=True).stdout

    def clone(self,root,name):
        import subprocess
        source=root/(name+'-origin');source.mkdir();self.git(source,'init','-q')
        self.git(source,'config','user.email','fixture@example.invalid');self.git(source,'config','user.name','fixture')
        (source/'keep.txt').write_text('tracked data');self.git(source,'add','.');self.git(source,'commit','-qm','fixture')
        clone=root/'srv/codex/projects'/name;clone.parent.mkdir(parents=True,exist_ok=True)
        subprocess.run(['git','clone','-q',str(source),str(clone)],check=True,capture_output=True)
        self.git(clone,'config','user.email','fixture@example.invalid');self.git(clone,'config','user.name','fixture')
        return clone

    def test_archive_manifest_and_occupied_bytes_share_literal_exclusions(self):
        import subprocess,tarfile
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,exclusions=self.fixture(root);clone=self.clone(root,'clean-work')
            dependency=root/'srv/codex/app[1]/node_modules';dependency.mkdir(parents=True);(dependency/'big').write_bytes(b'x'*131072)
            projectdeps=root/'srv/codex/projects/node_modules';projectdeps.mkdir();(projectdeps/'pkg').write_text('dependency')
            rootdeps=root/'root/deep/node_modules';rootdeps.mkdir(parents=True);(rootdeps/'pkg').write_text('rebuild')
            keep=root/'srv/codex/kod-k2-out/report.txt';keep.parent.mkdir();keep.write_text('unique output')
            outside=root/'opt/node_modules';outside.mkdir(parents=True);(outside/'unique').write_text('keep outside targets')
            expected,occupied=ns['scan_manifest']([str(root)],exclusions)
            ns['validate_rebuildable_clones'](exclusions)
            self.assertEqual([x['path'] for x in exclusions['rebuildable_work_clones']],[str(clone)])
            self.assertIn('[remote \"origin\"]',exclusions['rebuildable_work_clones'][0]['config'])
            for path in (dependency,rootdeps,projectdeps,clone):self.assertNotIn(str(path.relative_to(root)),expected[str(root)])
            for path in (keep,outside/'unique',root/'clean-work-origin/.git/HEAD'):self.assertIn(str(path.relative_to(root)),expected[str(root)])
            archive=root.parent/(root.name+'.fixture.tar')
            opts=['--exclude=./'+str(pathlib.Path(p).relative_to(root)) for p in ns['filesystem_exclusions'](str(root),exclusions)]
            subprocess.run(['tar','--create','--file='+str(archive),'--no-wildcards','--anchored','-C',str(root),*opts,'.'],check=True,capture_output=True)
            with tarfile.open(archive) as tf:members={m.name.removeprefix('./').rstrip('/') or '.' for m in tf}
            self.assertTrue(set(expected[str(root)])<=members)
            for path in (dependency,rootdeps,projectdeps,clone):self.assertFalse(any(m==str(path.relative_to(root)) or m.startswith(str(path.relative_to(root))+'/') for m in members))
            with patch.dict(ns,{'resolve_rebuildable_exclusions':lambda root:([],[],[])}):all_expected,all_bytes=ns['scan_manifest']([str(root)],dict(exclusions))
            self.assertGreater(all_bytes-occupied,131072);self.assertIn(str(dependency.relative_to(root)),all_expected[str(root)])
            docs=ns['rebuildable_restore_text'](exclusions)
            for command in ('npm ci','git clone','uv sync'):self.assertIn(command,docs)
            self.assertIn(str(clone),docs)

    def test_dirty_unpushed_ignored_non_git_and_hidden_index_clones_stay(self):
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,exclusions=self.fixture(root)
            for kind in ('dirty','unpushed','ignored','hidden','stash','localbranch','gitdata','hook','tag'):
                clone=self.clone(root,kind+'-work')
                if kind=='dirty':(clone/'unique').write_text('untracked')
                elif kind=='ignored':
                    (clone/'.git/info/exclude').write_text('secret-output\n');(clone/'secret-output').write_text('unique')
                elif kind=='gitdata':(clone/'.git/unique-report').write_text('unique Git-directory data')
                elif kind=='hook':(clone/'.git/hooks/pre-commit').write_text('unique custom hook')
                elif kind=='tag':self.git(clone,'tag','-a','unpublished','-m','unique unpublished annotation')
                elif kind=='hidden':
                    self.git(clone,'update-index','--assume-unchanged','keep.txt');(clone/'keep.txt').write_text('unique hidden edit')
                else:
                    (clone/'keep.txt').write_text('local change');self.git(clone,'add','keep.txt')
                    if kind=='stash':self.git(clone,'stash','push','-qm','fixture')
                    else:
                        if kind=='localbranch':self.git(clone,'checkout','-qb','local-only')
                        self.git(clone,'commit','-qm','local-only')
                        if kind=='localbranch':self.git(clone,'checkout','-q','-')
                self.assertFalse(ns['rebuildable_clone'](clone)[0],kind)
            non_git=root/'srv/codex/projects/non-git-work';non_git.mkdir();(non_git/'data.db').write_text('unique DB')
            expected,_=ns['scan_manifest']([str(root)],exclusions)
            for kind in ('dirty','unpushed','ignored','hidden','stash','localbranch','gitdata','hook','tag','non-git'):
                prefix='srv/codex/projects/'+kind+'-work';self.assertIn(prefix,expected[str(root)])
                self.assertTrue(any(m.startswith(prefix+'/') for m in expected[str(root)]))
            self.assertEqual(len(exclusions['kept_work_clones']),10)

    def test_guard_rechecks_clean_clone_on_rescan(self):
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,exclusions=self.fixture(root);clone=self.clone(root,'changing-work')
            expected,_=ns['scan_manifest']([str(root)],exclusions);self.assertNotIn('srv/codex/projects/changing-work',expected[str(root)])
            (clone/'new-report').write_text('unique')
            with self.assertRaisesRegex(RuntimeError,'changed during capture'):
                ns['validate_rebuildable_clones'](exclusions)
            expected,_=ns['scan_manifest']([str(root)],exclusions);self.assertIn('srv/codex/projects/changing-work/new-report',expected[str(root)])


    def test_unreachable_git_objects_and_custom_sample_hooks_keep_clone(self):
        import subprocess
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,exclusions=self.fixture(root)
            clone=self.clone(root,'dangling-work')
            subprocess.run(['git','-C',str(clone),'hash-object','-w','--stdin'],input=b'unique dangling blob',check=True,capture_output=True)
            self.assertFalse(ns['rebuildable_clone'](clone)[0])
            clone=self.clone(root,'sample-work')
            (clone/'.git/hooks/pre-commit.sample').write_text('custom sample with unique work')
            self.assertFalse(ns['rebuildable_clone'](clone)[0])
            expected,_=ns['scan_manifest']([str(root)],exclusions)
            for name in ('dangling-work','sample-work'):
                self.assertIn('srv/codex/projects/'+name,expected[str(root)])


    def test_unique_head_and_branch_reflogs_are_preserved_and_revalidated(self):
        import base64,json
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);ns,exclusions=self.fixture(root);clone=self.clone(root,'reflog-work')
            logs=[clone/'.git/logs/HEAD',next((clone/'.git/logs/refs/heads').iterdir())]
            for i,log in enumerate(logs):
                lines=log.read_text().splitlines()
                lines[-1]=lines[-1].split('\t')[0]+'\tunique local investigation note '+str(i)
                log.write_text('\n'.join(lines)+'\n')
            expected,_=ns['scan_manifest']([str(root)],exclusions)
            self.assertNotIn('srv/codex/projects/reflog-work',expected[str(root)])
            ns['validate_rebuildable_clones'](exclusions)
            # This exact JSON is what save(exclusions.json) archives in the stage.
            record=json.loads(json.dumps(exclusions))['rebuildable_work_clones'][0]
            for log in logs:
                relative=str(log.relative_to(clone/'.git'))
                stored=record['git_metadata'][relative]
                self.assertEqual(base64.b64decode(stored['data_base64']),log.read_bytes())
                self.assertEqual(stored['mode'],log.stat().st_mode & 0o777)
            logs[0].write_text(logs[0].read_text().replace('unique local investigation note','changed unique note'))
            with self.assertRaisesRegex(RuntimeError,'metadata changed'):
                ns['validate_rebuildable_clones'](exclusions)


class SpaceRuleTests(unittest.TestCase):
    NAMES = ['vps-full-20261208T161328Z.tar', 'vps-full-20261207T030000Z.tar']

    def sidecar(self, metadata, name, size, status='success', filename=None, raw=None):
        payload = raw if raw is not None else json.dumps(
            {'status': status, 'filename': filename if filename is not None else name, 'bytes': size})
        (metadata / (name + '.json')).write_text(payload)

    def test_newest_valid_sidecar_is_selected_by_name_not_mtime(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            metadata = pathlib.Path(td) / 'metadata'; metadata.mkdir()
            self.sidecar(metadata, self.NAMES[1], 90_000_000_000)
            self.sidecar(metadata, self.NAMES[0], 37_014_016_000)
            # Filesystem mtime deliberately contradicts the embedded timestamp.
            (metadata / (self.NAMES[0] + '.json')).touch()
            os.utime(metadata / (self.NAMES[0] + '.json'), (1, 1))
            chosen = ns['space_requirement'](metadata)
            self.assertEqual(chosen['basis'], 'newest-sidecar')
            self.assertEqual(chosen['last_tar_name'], self.NAMES[0])
            self.assertEqual(chosen['last_tar_bytes'], 37_014_016_000)
            self.assertEqual(chosen['estimated_peak'], 2 * 37_014_016_000)
            self.assertEqual(chosen['headroom'], 10 * 1024 ** 3)
            report = ns['space_report'](1, 90_000_000_000, metadata)
            self.assertEqual(report['required_bytes'], 2 * 37_014_016_000 + 10 * 1024 ** 3)
            self.assertTrue(report['sufficient'])

    def test_invalid_sidecars_are_skipped_and_fallback_is_strict(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td); metadata = root / 'metadata'; metadata.mkdir()
            base = {'status': 'success', 'filename': self.NAMES[0], 'bytes': 37_014_016_000}
            for suffix, payload in [
                ('corrupt', '{not json'),
                ('failure', json.dumps(dict(base, status='failed'))),
                ('bool-bytes', json.dumps(dict(base, bytes=True))),
                ('zero-bytes', json.dumps(dict(base, bytes=0))),
                ('negative-bytes', json.dumps(dict(base, bytes=-5))),
                ('mismatch', json.dumps(dict(base, filename=self.NAMES[1]))),
            ]:
                with self.subTest(suffix=suffix):
                    (metadata / 'vps-full-20261206T010000Z.tar.json').write_text(payload)
                    self.assertEqual(ns['space_requirement'](metadata)['basis'], 'occupied-fallback')
            (metadata / 'vps-full-20261206T010000Z.tar.json').unlink()
            link = metadata / 'vps-full-20261206T010000Z.tar.json'
            link.symlink_to(metadata / 'real.json')
            self.assertEqual(ns['space_requirement'](metadata)['basis'], 'occupied-fallback')
            link.unlink()
            (metadata / 'vps-full-20261206T010000Z.tar.json').mkdir()
            self.assertEqual(ns['space_requirement'](metadata)['basis'], 'occupied-fallback')
            self.assertEqual(ns['space_report'](123, 122, metadata),
                             {'free_bytes': 122, 'occupied_disk_bytes': 123, 'required_bytes': 123,
                              'sufficient': False, 'basis': 'occupied-fallback', 'last_tar_name': None,
                              'last_tar_bytes': None, 'estimated_peak': None, 'headroom': None})
            self.assertEqual(ns['space_requirement'](root / 'absent')['basis'], 'occupied-fallback')

    def test_both_sites_report_the_same_shared_fields(self):
        tree = ast.parse((HERE / 'backup.py').read_text())
        preflight = next(n for n in tree.body if isinstance(n, ast.FunctionDef)
                         and n.name == 'space_preflight')
        self.assertIn('space_report(', ast.unparse(preflight))
        body = next(n.body for n in tree.body if isinstance(n, ast.Try))
        save_node = next(n for n in body if isinstance(n, ast.Expr)
                         and isinstance(n.value, ast.Call) and isinstance(n.value.func, ast.Name)
                         and n.value.func.id == 'save' and 'space-check.json' in ast.unparse(n))
        computed = body[body.index(save_node) - 1]
        self.assertIn('space_report(', ast.unparse(computed))
        guard = body[body.index(save_node) + 1]
        self.assertIn('space[', ast.unparse(guard))
        shared = next(n for n in tree.body if isinstance(n, ast.FunctionDef)
                      and n.name == 'space_report')
        text = ast.unparse(shared)
        for key in ('free_bytes', 'occupied_disk_bytes', 'required_bytes', 'sufficient',
                    'basis', 'last_tar_bytes', 'estimated_peak', 'headroom'):
            self.assertIn(key, text)


class RetentionSafetyTests(unittest.TestCase):
    def setUp(self):
        self.ns = load_backup_functions()
        self.ns['note'] = lambda *a: None

    def test_corrupt_sidecar_is_skipped_and_kept(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261005T010000Z.tar', 'vps-full-20261004T010000Z.tar']
            downloads, records = RetentionTests.fixture(self, root, names)
            (records / (names[1] + '.json')).write_text('{corrupt')
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertEqual(result['retained'], names[:1])
            self.assertEqual(result['removed'], [])
            self.assertTrue((downloads / names[1]).exists())
            self.assertTrue((records / (names[1] + '.json')).exists())

    def test_mismatched_digest_or_size_is_never_deleted(self):
        import hashlib
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261005T010000Z.tar', 'vps-full-20261004T010000Z.tar']
            downloads, records = RetentionTests.fixture(self, root, names)
            record = json.loads((records / (names[1] + '.json')).read_text())
            record['sha256'] = hashlib.sha256(b'other').hexdigest()
            (records / (names[1] + '.json')).write_text(json.dumps(record))
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertEqual(result['removed'], [])
            self.assertTrue((downloads / names[1]).exists())
            record['sha256'] = hashlib.sha256(b'archive-' + names[1].encode()).hexdigest()
            record['bytes'] = 1
            (records / (names[1] + '.json')).write_text(json.dumps(record))
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertEqual(result['removed'], [])
            self.assertTrue((downloads / names[1]).exists())

    def test_unregistered_tar_and_failed_publication_are_never_deleted(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261005T010000Z.tar', 'vps-full-20261004T010000Z.tar']
            downloads, records = RetentionTests.fixture(self, root, names)
            unregistered = downloads / 'vps-full-20261003T010000Z.tar'
            unregistered.write_bytes(b'no sidecar')
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertTrue(unregistered.exists())
            self.assertEqual(result['removed'], [])
            # A failed publication (published tar not the newest verified) prunes nothing.
            for name in names[1:]:
                (downloads / name).write_bytes(b'archive-' + name.encode())
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertEqual(result['removed'], [])
            for name in names[1:]:
                self.assertTrue((downloads / name).exists())

    def test_latest_verified_tar_is_always_kept(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261005T010000Z.tar', 'vps-full-20261004T010000Z.tar']
            downloads, records = RetentionTests.fixture(self, root, names)
            result = {'removed': []}
            self.ns['preserve_pending_tars'](records, downloads, result)
            self.assertTrue((downloads / names[0]).exists())
            self.assertEqual(result['retained'], names)


class CleanupLogSchemaTests(unittest.TestCase):
    def test_g_line_schema_and_dryrun_prefix(self):
        ns = load_backup_functions()
        line = ns['cleanup_log_line']('staging', '/fixture/stage', 12, 'stale attempt stage removed')
        self.assertRegex(line, r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0[23]:00 staging /fixture/stage size=12 stale attempt stage removed\n$')
        self.assertEqual(ns['cleanup_log_line']('staging', '/fixture/stage', -1, 'unknown'),
                         line.split(' size=')[0] + ' size=unknown unknown\n')
        self.assertIn('DRYRUN staging /fixture/stage size=12',
                      ns['cleanup_log_line']('staging', '/fixture/stage', 12, 'reason', dry_run=True))
        with tempfile.TemporaryDirectory() as td:
            target = pathlib.Path(td) / 'disk-cleanup.log'
            ns['log_cleanup_action']('staging', '/fixture/stage', 12, 'reason', log_path=str(target))
            ns['log_cleanup_action']('staging', '/fixture/partial', 3, 'leftover', log_path=str(target))
            lines = target.read_text().splitlines()
            self.assertEqual(len(lines), 2)
            self.assertTrue(all(' staging ' in line and ' size=' in line for line in lines))


class StagingCleanupTests(unittest.TestCase):
    STAMP = '20261211T100000Z'

    def recorder(self, ns, lines):
        return lambda rule, path, size, reason, **kw: lines.append(
            ns['cleanup_log_line'](rule, path, size, reason, kw.get('dry_run', False)))

    def fixture(self, root, stamp=None):
        stamp = stamp or self.STAMP
        downloads = root / 'downloads'; downloads.mkdir(parents=True, exist_ok=True)
        records = root / 'metadata'; records.mkdir(parents=True, exist_ok=True)
        wf = root / 'workflow'; wf.mkdir(parents=True, exist_ok=True)
        stage = root / ('staging-' + stamp); stage.mkdir()
        (stage / 'workflow-marker.json').write_text(
            json.dumps({'workflow': 'vps-full-backup', 'stamp': stamp}))
        (stage / 'documentation').mkdir()
        (stage / 'documentation' / 'backup.log').write_text('failure diagnostics')
        (stage / 'root.tar.zst').write_bytes(b'payload')
        name = 'vps-full-' + stamp + '.tar'
        for suffix in ('.partial', '.failed'):
            (downloads / (name + suffix)).write_bytes(suffix.encode())
        (downloads / name).write_bytes(b'verified tar')
        (records / (name + '.json')).write_text('{}')
        identity = {'stamp': stamp, 'name': name, 'root': str(root), 'workflow': 'vps-full-backup'}
        return stage, name, wf, downloads, records, identity

    def test_cleanup_removes_only_matching_identity_and_logs_g_lines(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            other_stage, other_name, _, _, _, _ = self.fixture(root, '20261210T100000Z')
            unrelated = root / 'unrelated-data'; unrelated.mkdir(); (unrelated / 'keep').write_text('keep')
            lines = []
            removed = ns['cleanup_attempt_stage'](root, wf, identity, log_action=self.recorder(ns, lines),
                                                  retain=True, owner_uid=os.getuid())
            self.assertFalse(stage.exists())
            self.assertFalse((downloads / (name + '.partial')).exists())
            self.assertFalse((downloads / (name + '.failed')).exists())
            self.assertTrue((downloads / name).exists())
            self.assertTrue((records / (name + '.json')).exists())
            self.assertTrue((other_stage).exists())
            self.assertTrue((downloads / (other_name + '.partial')).exists())
            self.assertTrue((unrelated / 'keep').exists())
            self.assertTrue((wf / ('attempt-' + self.STAMP + '-diagnostics') / 'backup.log').exists())
            self.assertTrue(lines)
            self.assertTrue(all(re.match(r'^\d{4}-\d{2}-\d{2}T.*DRYRUN', line) is None for line in lines))
            self.assertTrue(all(' staging ' in line and ' size=' in line for line in lines))
            self.assertTrue(any('stale attempt stage removed' in line for line in lines))
            self.assertTrue(any('leftover attempt artifact removed' in line for line in lines))
            self.assertEqual(len(removed), len([line for line in lines if 'BEGIN ' not in line]))

    def test_wrong_stamp_marker_symlink_and_nonroot_are_refused(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            lines = []
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, dict(identity, stamp='20261209T100000Z'),
                                                         owner_uid=os.getuid()), [])
            self.assertTrue(stage.exists())
            marker = stage / 'workflow-marker.json'
            marker.write_text(json.dumps({'workflow': 'other', 'stamp': self.STAMP}))
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid()), [])
            self.assertTrue(stage.exists())
            marker.write_text(json.dumps({'workflow': 'vps-full-backup', 'stamp': '19990101T000000Z'}))
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid()), [])
            self.assertTrue(stage.exists())
            marker.unlink(); marker.symlink_to(stage / 'root.tar.zst')
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid()), [])
            self.assertTrue(stage.exists())
            self.assertTrue((stage / 'root.tar.zst').exists())
            marker.unlink()
            marker.write_text(json.dumps({'workflow': 'vps-full-backup', 'stamp': self.STAMP}))
            # Ownership guard: refuse when the supplied owner does not own the
            # stage. Use a UID that is never the real owner so this assertion
            # holds under root and non-root fixture runs alike (a literal 0
            # would be accepted when the suite itself runs as root). Exercise
            # both the root value and a non-root value; exclude only the real
            # owner, which is the positive case covered above.
            real_uid = os.getuid()
            for wrong_uid in sorted({0, real_uid + 1} - {real_uid}):
                with self.subTest(wrong_uid=wrong_uid):
                    self.assertEqual(ns['cleanup_attempt_stage'](
                        root, wf, identity, owner_uid=wrong_uid), [])
                    self.assertTrue(stage.exists())

    def test_symlink_inside_stage_is_unlinked_without_following(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            outside = root / 'outside-secret'; outside.write_bytes(b'do not touch')
            (stage / 'escape').symlink_to(outside)
            ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid())
            self.assertFalse(stage.exists())
            self.assertEqual(outside.read_bytes(), b'do not touch')

    def test_missing_marker_is_refused(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            (stage / 'workflow-marker.json').unlink()
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity,
                                                         owner_uid=os.getuid()), [])
            self.assertTrue(stage.exists())
            self.assertTrue((downloads / (name + '.partial')).exists())

    def test_timeout_recovery_cleans_only_the_persisted_identity(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            other_stage, other_name, _, other_downloads, _, _ = self.fixture(root, '20261210T100000Z')
            state = wf / 'recovery.json'
            state.write_text(json.dumps({'attempt': identity, 'recovery_complete': True}))
            events = []
            real_cleanup = ns['cleanup_attempt_stage']
            ns.update(STATE=state, BASE=root, WF=wf,
                      acquire_packaging_lock=lambda notify: events.append('acquire') or 'lock',
                      release_packaging_lock=lambda lock, notify: events.append('release'),
                      log_cleanup_action=lambda *a, **kw: events.append(a[1]))
            ns['cleanup_attempt_stage'] = lambda *a, **kw: real_cleanup(
                *a, **dict(kw, owner_uid=os.getuid()))
            ns['cleanup_stale_attempt'](lambda *a: None)
            self.assertEqual(events[0], 'acquire')
            self.assertIn('release', events)
            self.assertFalse(stage.exists())
            self.assertFalse((downloads / (name + '.partial')).exists())
            self.assertTrue((wf / ('attempt-' + self.STAMP + '-diagnostics')).exists())
            self.assertTrue(other_stage.exists())
            self.assertTrue((other_downloads / (other_name + '.partial')).exists())

    def test_mount_crossing_inspection_error_fails_closed(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            lines = []
            original = ns['_stage_entries']
            ns['_stage_entries'] = lambda *a: (_ for _ in ()).throw(RuntimeError('mount crossing'))
            try:
                ns['cleanup_attempt_stage'](root, wf, identity, log_action=self.recorder(ns, lines),
                                            owner_uid=os.getuid())
            finally:
                ns['_stage_entries'] = original
            self.assertTrue(stage.exists())
            self.assertTrue(any('refused' in line and 'mount crossing' in line for line in lines))

    def test_recovery_cli_uses_guarded_cleanup_and_identity_is_persisted_before_work(self):
        tree = ast.parse((HERE / 'backup.py').read_text())
        recover = next(n for n in tree.body if isinstance(n, ast.If)
                       and "'recover'" in ast.unparse(n.test))
        source = ast.unparse(recover)
        self.assertIn('LOCK_NB', source)
        self.assertIn('recover()', source)
        self.assertLess(source.index('LOCK_NB'), source.index('cleanup_stale_attempt('))
        ns = load_backup_functions()
        for name in ('cleanup_attempt_stage', 'cleanup_stale_attempt', 'load_attempt_identity',
                     'retain_failure_diagnostics', 'remove_stage_tree', 'log_cleanup_action'):
            self.assertTrue(callable(ns.get(name)), name + ' missing')
        with tempfile.TemporaryDirectory() as td:
            state = pathlib.Path(td) / 'recovery.json'
            identity = {'stamp': self.STAMP, 'name': 'vps-full-' + self.STAMP + '.tar', 'root': td}
            state.write_text(json.dumps({'attempt': identity}))
            ns['STATE'] = state
            self.assertEqual(ns['load_attempt_identity'](), identity)
            state.write_text('{broken')
            self.assertIsNone(ns['load_attempt_identity']())
        body = next(n.body for n in tree.body if isinstance(n, ast.Try))
        initial = next(n for n in tree.body if isinstance(n, ast.Assign)
                       and "'stopped'" in ast.unparse(n) and "'containers'" in ast.unparse(n))
        self.assertIn("'attempt'", ast.unparse(initial))
        self.assertLess(tree.body.index(initial), tree.body.index(next(
            n for n in tree.body if isinstance(n, ast.Try))))


class StageAdversarialTests(StagingCleanupTests):
    def test_same_device_bind_and_mounted_downloads_are_refused(self):
        for kind in ('documentation', 'downloads'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                stage, name, wf, downloads, records, identity = self.fixture(root)
                ns = load_backup_functions()
                ns['backup_mount_paths'] = lambda: {stage / 'documentation' if kind == 'documentation' else downloads}
                self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity,
                                                            owner_uid=os.getuid()), [])
                self.assertTrue(stage.exists())
                self.assertTrue((downloads / (name + '.partial')).exists())
                self.assertFalse((wf / ('attempt-' + self.STAMP + '-diagnostics')).exists())

    def test_symlinked_download_parent_cannot_remove_external_artifacts(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            downloads.rename(root / 'outside')
            downloads.symlink_to(root / 'outside', target_is_directory=True)
            ns = load_backup_functions()
            self.assertEqual(ns['cleanup_attempt_stage'](root, wf, identity,
                                                        owner_uid=os.getuid()), [])
            self.assertTrue((root / 'outside' / (name + '.partial')).exists())
            self.assertTrue(stage.exists())

    def test_diagnostics_symlink_is_never_followed(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            outside = root / 'outside'; outside.mkdir()
            (wf / ('attempt-' + self.STAMP + '-diagnostics')).symlink_to(outside, target_is_directory=True)
            ns = load_backup_functions()
            ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid())
            self.assertEqual(list(outside.iterdir()), [])
            self.assertTrue(stage.exists())

    def test_parent_swap_never_unlinks_external_stage_content(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            outside = root / 'outside'; outside.mkdir()
            (outside / 'backup.log').write_text('protected')
            ns = load_backup_functions()
            original = os.unlink
            changed = []
            def swap(path, *args, **kwargs):
                if path == 'backup.log' and not changed:
                    (stage / 'documentation').rename(stage / 'renamed')
                    (stage / 'documentation').symlink_to(outside, target_is_directory=True)
                    changed.append(True)
                return original(path, *args, **kwargs)
            with patch.object(ns['os'], 'unlink', side_effect=swap):
                ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid())
            self.assertEqual((outside / 'backup.log').read_text(), 'protected')
            self.assertTrue((downloads / (name + '.partial')).exists())

    def test_recovery_refuses_identity_root_outside_configured_base(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            state = wf / 'recovery.json'
            state.write_text(json.dumps({'attempt': dict(identity, root=str(root / 'other'))}))
            ns = load_backup_functions(); ns.update(BASE=root, WF=wf, STATE=state)
            ns['acquire_packaging_lock'] = lambda *a: self.fail('must refuse before packaging')
            self.assertEqual(ns['cleanup_stale_attempt'](lambda *a: None), [])
            self.assertTrue(stage.exists())

    def test_live_workflow_lock_prevents_recovery_cleanup(self):
        import fcntl, subprocess, sys
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            stage, name, wf, downloads, records, identity = self.fixture(root)
            state = wf / 'recovery.json'
            payload = json.dumps({'attempt': identity, 'recovery_complete': True})
            state.write_text(payload)
            with (wf / 'lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                env = dict(os.environ, VPS_BACKUP_BASE=str(root), VPS_BACKUP_WORKFLOW=str(wf))
                result = subprocess.run([sys.executable, str(HERE / 'backup.py'), 'recover'],
                                        env=env, capture_output=True, timeout=10)
            self.assertNotEqual(result.returncode, 0)
            self.assertTrue(stage.exists())
            self.assertEqual(state.read_text(), payload)

    def test_log_symlink_refuses_without_overwriting_target(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            target = root / 'protected'; target.write_text('keep')
            log = root / 'log'; log.symlink_to(target)
            with self.assertRaises(OSError):
                ns['log_cleanup_action']('staging', '/fixture', 1, 'reason', log_path=log)
            self.assertEqual(target.read_text(), 'keep')

    def test_pending_tars_survive_replacement_disappearance(self):
        ns = load_backup_functions()
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            names = ['vps-full-20261211T010000Z.tar', 'vps-full-20261210T010000Z.tar']
            downloads, records = RetentionTests.fixture(self, root, names)
            (downloads / names[0]).unlink()  # model a verified gate deletion in fixture
            result = {}
            ns['preserve_pending_tars'](records, downloads, result)
            self.assertTrue((downloads / names[1]).exists())
            self.assertEqual(result['removed'], [])
            self.assertTrue(all((records / (n + '.json')).exists() for n in names))

    def test_interrupted_diagnostics_retention_does_not_block_recovery(self):
        for complete in (False, True):
            with self.subTest(diagnostic_copy_complete=complete), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                stage, name, wf, downloads, records, identity = self.fixture(root)
                ns = load_backup_functions()
                first = wf / ('attempt-' + self.STAMP + '-diagnostics')
                if complete:
                    ns['retain_failure_diagnostics'](wf, stage, self.STAMP, os.getuid())
                    retained = 'failure diagnostics'
                else:
                    first.mkdir()
                    retained = 'partial diagnostic evidence'
                    (first / 'backup.log').write_text(retained)
                # Model death partway through copying or before stage deletion.
                self.assertTrue(stage.exists())
                removed = ns['cleanup_attempt_stage'](root, wf, identity, owner_uid=os.getuid())
                self.assertTrue(removed)
                self.assertFalse(stage.exists())
                self.assertFalse((downloads / (name + '.partial')).exists())
                self.assertFalse((downloads / (name + '.failed')).exists())
                self.assertTrue((downloads / name).exists())
                self.assertTrue((records / (name + '.json')).exists())
                self.assertEqual((first / 'backup.log').read_text(), retained)
                retry = wf / (first.name + '-retry1')
                self.assertEqual((retry / 'backup.log').read_text(), 'failure diagnostics')


if __name__ == '__main__':
    unittest.main()

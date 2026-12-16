import ast
import os
import pathlib
import unittest
from unittest.mock import patch

HERE=pathlib.Path(__file__).resolve().parent

class PathOverrideTests(unittest.TestCase):
    def test_backup_and_runner_paths_default_and_override(self):
        for filename,names in [('backup.py',{'BASE','WF','STATE'}),('runner.py',{'WF','BACKUP'})]:
            tree=ast.parse((HERE/filename).read_text())
            nodes=[n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id in names for t in n.targets)]
            for env,base,wf in [({},'/srv/vps-backups','/srv/vps-backups/workflow'),
                                ({'VPS_BACKUP_BASE':'/fixture/base'},'/fixture/base','/fixture/base/workflow'),
                                ({'VPS_BACKUP_BASE':'/fixture/base','VPS_BACKUP_WORKFLOW':'/fixture/wf'},'/fixture/base','/fixture/wf')]:
                with self.subTest(filename=filename,env=env),patch.dict(os.environ,env,clear=True):
                    ns={'os':os,'pathlib':pathlib}
                    exec(compile(ast.Module(body=nodes,type_ignores=[]),'paths','exec'),ns)
                    self.assertEqual(str(ns['WF']),wf)
                    if filename=='backup.py':
                        self.assertEqual(str(ns['BASE']),base)
                        self.assertEqual(str(ns['STATE']),wf+'/recovery.json')
                    else:self.assertEqual(ns['BACKUP'],['/usr/bin/python3',wf+'/backup.py'])

    def test_runner_status_path_override(self):
        import json,sys,tempfile,runner
        root=pathlib.Path(tempfile.mkdtemp());status=root/'custom-status.json'
        preflight=[sys.executable,'-c','import json;print(json.dumps({"free_bytes":1,"occupied_disk_bytes":2,"required_bytes":2,"sufficient":False}));raise SystemExit(10)']
        with patch.dict(os.environ,{'VPS_BACKUP_PREFLIGHT_STATUS':str(status)}):
            self.assertEqual(runner.work(root,['must-not-run'],[sys.executable,'-c','pass'],preflight=preflight),1)
        self.assertEqual(json.loads(status.read_text())['returncode'],10)
        self.assertFalse((root/'space-preflight.json').exists())

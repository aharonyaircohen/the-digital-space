"""Opt-in integration test. Starts only a uniquely named harmless fixture unit."""
import json
import os
import pathlib
import subprocess
import tempfile
import time
import unittest
import uuid

HERE=pathlib.Path(__file__).resolve().parent

@unittest.skipUnless(os.environ.get('VPS_BACKUP_TEST_SYSTEMD')=='1','set VPS_BACKUP_TEST_SYSTEMD=1 for harmless transient-unit test')
class SystemdIntegrationTests(unittest.TestCase):
    def test_detached_unit_runs_two_attempts_and_stop_post_recovery(self):
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);events=root/'events';fixture=root/'fixture.py'
            fixture.write_text('import pathlib,sys,time\nwith pathlib.Path(sys.argv[1]).open("a") as f:f.write(sys.argv[2]+"\\n")\nif sys.argv[2]=="backup":time.sleep(0.1);sys.exit(1)\n')
            backup=['/usr/bin/python3',str(fixture),str(events),'backup']
            recover=['/usr/bin/python3',str(fixture),str(events),'recover']
            code=('import sys,pathlib;sys.path.insert(0,'+repr(str(HERE))+');import runner;sys.exit(runner.work(pathlib.Path('+repr(td)+'),'+repr(backup)+','+repr(recover)+',timeout=2))')
            unit='vps-backup-fixture-'+uuid.uuid4().hex
            launched=subprocess.run(['/usr/bin/systemd-run','--unit='+unit,'--collect','--property=Type=exec','--property=Restart=no','--property=RuntimeMaxSec=15','--property=TimeoutStopSec=2','--property=KillMode=control-group','--property=ExecStopPost='+' '.join(recover),'/usr/bin/python3','-c',code],capture_output=True,timeout=5)
            self.assertEqual(launched.returncode,0,launched.stderr.decode())
            deadline=time.monotonic()+10
            while time.monotonic()<deadline:
                lines=events.read_text().splitlines() if events.exists() else []
                if lines.count('recover')==4:break
                time.sleep(0.05)
            self.assertEqual(lines,['recover','backup','recover','backup','recover','recover'])
            result=json.loads((root/'runner-result.json').read_text())
            self.assertEqual(result['status'],'failed')
            self.assertEqual(len(result['attempts']),2)

if __name__=='__main__':unittest.main()

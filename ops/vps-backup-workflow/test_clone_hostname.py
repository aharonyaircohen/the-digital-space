"""Clone routing regressions; never execute the backup's top-level code."""
import ast
import pathlib
import unittest

HERE = pathlib.Path(__file__).resolve().parent
HOST = 'srv2051088.hstgr.cloud'
SITE = HOST + ', hermes.gameofcreation.tech {'


class CloneHostnameTests(unittest.TestCase):
    def tree(self):
        return ast.parse((HERE / 'backup.py').read_text())

    def test_all_literal_network_targets_use_this_clone(self):
        urls = [n.value for n in ast.walk(self.tree())
                if isinstance(n, ast.Constant) and isinstance(n.value, str)
                and n.value.startswith('https://')]
        self.assertTrue(urls)
        self.assertTrue(all(u.startswith('https://' + HOST + '/') for u in urls), urls)

    def test_download_url_uses_this_clone(self):
        assignment = next(n for n in ast.walk(self.tree()) if isinstance(n, ast.Assign)
                          and any(isinstance(t, ast.Name) and t.id == 'url' for t in n.targets))
        ns = {'name': 'vps-full-20261011T120000Z.tar'}
        exec(compile(ast.Module(body=[assignment], type_ignores=[]), 'url-fixture', 'exec'), ns)
        self.assertEqual(ns['url'], 'https://' + HOST + '/backups/' + ns['name'])

    def test_route_insertion_matches_current_multi_hostname_site(self):
        assignment = next(n for n in ast.walk(self.tree()) if isinstance(n, ast.Assign)
                          and any(isinstance(t, ast.Name) and t.id == 'new' for t in n.targets)
                          and isinstance(n.value, ast.Call) and isinstance(n.value.func, ast.Attribute)
                          and isinstance(n.value.func.value, ast.Name) and n.value.func.value.id == 'old')
        ns = {'old': SITE + '\n    respond 200\n}\n', 'block': '    # protected backup fixture\n'}
        exec(compile(ast.Module(body=[assignment], type_ignores=[]), 'route-fixture', 'exec'), ns)
        self.assertEqual(ns['new'].count(ns['block']), 1)
        self.assertTrue(ns['new'].startswith(SITE + '\n' + ns['block']))


if __name__ == '__main__':
    unittest.main()

import json,os,re,sys,urllib.request
assert os.environ.get('T130_SANDBOX_CLEANUP_APPROVED')=='yes'
sid='srv-dc3hk5gu01pc73emb7n0'; key=sys.argv[1]
run_id=os.environ.get('T135_RUN_ID','')
assert not run_id or re.fullmatch(r'[a-z0-9][a-z0-9-]{0,60}',run_id)
root='/srv/ops/secrets/t135-e2e'+('/'+run_id if run_id else '')
snap=json.load(open(root+'/snapshot.json'))
assert key in snap['touchedEnv'] and not snap['touchedEnv'][key]['present']
assert key in snap['activationKeys']
# Explicit task-specific removal approval; fixed service/key, no bulk mutations.
text=open('/proc/1/root/srv/ops/secrets/render.env').read()
token=next(x.split('=',1)[1].strip().strip('"\'') for x in text.splitlines() if x.startswith('RENDER_API_KEY='))
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
req=urllib.request.Request('https://api.render.com/v1/services/'+sid+'/env-vars/'+key,method='DELETE',headers={'Authorization':'Bearer '+token})
try:
 with opener.open(req,timeout=60) as r: assert r.status==204
except Exception:
 print('Approved per-key cleanup failed',file=sys.stderr);sys.exit(1)
print('Approved temporary key removed')

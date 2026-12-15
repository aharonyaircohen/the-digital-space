#!/usr/bin/python3
import time, math, threading
import os, sys, subprocess as sp, json, pathlib, datetime, fcntl, stat, hashlib, sqlite3, tarfile, shutil, traceback, urllib.request, urllib.error, base64, re, signal, zoneinfo
BASE=pathlib.Path(os.environ.get('VPS_BACKUP_BASE','/srv/vps-backups')); WF=pathlib.Path(os.environ.get('VPS_BACKUP_WORKFLOW',str(BASE/'workflow'))); STATE=WF/'recovery.json'
os.umask(0o077)
ENV=os.environ.copy(); ENV.update(XDG_RUNTIME_DIR='/run/user/0',DBUS_SESSION_BUS_ADDRESS='unix:path=/run/user/0/bus')
ENV['PATH']='/root/.local/bin:/root/.hermes/tools/npm-12.0.2-linux-x64/bin:/root/.hermes/tools/node-26.7.0-linux-x64/bin:'+ENV.get('PATH','/usr/sbin:/usr/bin:/sbin:/bin')
def run(args,check=True,**kw):
 r=sp.run(args,env=ENV,stdout=sp.PIPE,stderr=sp.PIPE,**kw)
 if check and r.returncode: raise RuntimeError(f'{args[:3]} exited {r.returncode}: {r.stderr.decode(errors="replace")}')
 return r
def ctl(args,user=False,check=True): return run(['systemctl']+(['--user'] if user else [])+args,check=check)

REPORTING_TIMER='hc-reporting-channel.timer'
REPORTING_SCRIPT='/srv/ops/bin/hc-reporting-channel.sh'
REPORTING_PING_INTERVAL=600
REPORTING_PING_RETRY=60
REPORTING_PING_TIMEOUT=25
_reporting_pinger=None

def reporting_units():
    return (globals().get('REPORTING_TIMER','hc-reporting-channel.timer'),
            'hc-reporting-channel.service')

def _run_ping(script=None,timeout=None):
    # The sender owns HC env loading; this helper only delivers one bounded ping.
    script=script or globals().get('REPORTING_SCRIPT','/srv/ops/bin/hc-reporting-channel.sh')
    timeout=globals().get('REPORTING_PING_TIMEOUT',25) if timeout is None else timeout
    try:
        result=sp.run([script,'--backup-ping'],timeout=timeout,close_fds=True,
                      stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL)
        return result.returncode==0
    except (sp.TimeoutExpired,OSError):
        return False

def _ping_loop(stop,interval=None,retry=None,tick=None):
    interval=globals().get('REPORTING_PING_INTERVAL',600) if interval is None else interval
    retry=globals().get('REPORTING_PING_RETRY',60) if retry is None else retry
    tick=tick or globals().get('_run_ping')
    delay=interval
    while not stop.wait(delay):
        # Keep retrying briefly after transport failures; a later success
        # restores the normal cadence without any disk or journal writes.
        delay=interval if tick() else retry

def start_reporting_pinger(script=None,interval=None,retry=None,timeout=None,ping=None):
    stop_reporting_pinger()
    script=script or globals().get('REPORTING_SCRIPT','/srv/ops/bin/hc-reporting-channel.sh')
    timeout=globals().get('REPORTING_PING_TIMEOUT',25) if timeout is None else timeout
    ping=ping or globals().get('_run_ping')
    def tick():return ping(script,timeout)
    # Synchronous initial delivery: never stop the reporting timer on failure.
    if not tick():raise RuntimeError('Initial healthchecks ping failed; backup aborted before timer stop')
    stop=threading.Event()
    thread=threading.Thread(target=_ping_loop,args=(stop,interval,retry,tick),
                            name='hc-reporting-pinger',daemon=False)
    thread.start()
    globals()['_reporting_pinger']=(stop,thread)
    return globals().get('_reporting_pinger')

def stop_reporting_pinger():
    pinger=globals().get('_reporting_pinger')
    globals()['_reporting_pinger']=None
    if pinger is None:return
    stop,thread=pinger
    stop.set()
    if thread is not None and thread is not threading.current_thread():thread.join()

def save(p,obj):
 t=pathlib.Path(str(p)+'.tmp'); t.write_text(json.dumps(obj,indent=2)); t.replace(p)
def recover(defer_reporting=False):
 if not STATE.exists():
  stop_reporting_pinger();return {}
 s=json.loads(STATE.read_text()); errors=[]
 if s.get('recovery_complete'):
  stop_reporting_pinger();return s
 reporting=reporting_units()
 resume_unmanaged_hermes(s,errors)
 for u in reversed(s.get('frozen',[])):
  r=ctl(['thaw',u],check=False)
  if r.returncode:errors.append('thaw '+u)
 for u in reversed(s.get('user_frozen',[])):
  r=ctl(['thaw',u],user=True,check=False)
  if r.returncode:errors.append('user thaw '+u)
 for key,user in [('frozen',False),('user_frozen',True)]:
  for u in s.get(key,[]):
   observed=ctl(['show',u,'--property=FreezerState','--value'],user=user,check=False)
   if observed.returncode or observed.stdout.decode().strip()!='running':errors.append(('user ' if user else '')+'still frozen '+u)
 for u in reversed(s.get('stopped',[])):
  if u in reporting:
   if defer_reporting:continue
   stop_reporting_pinger()
  r=ctl(['start',u],check=False)
  if r.returncode:errors.append('start '+u)
 for u in reversed(s.get('user_stopped',[])):
  r=ctl(['start',u],user=True,check=False)
  if r.returncode:errors.append('user start '+u)
 for c in s.get('containers',[]):
  r=run(['docker','start',c],check=False)
  if r.returncode:errors.append('container start '+c)
 # Recover indirectly stopped services on failure/timeout as well as success.
 for key,user in [('sockets',False),('system',False),('user_sockets',True),('user',True),('timers',False)]:
  for u in s.get('original',{}).get(key,[]):
   if defer_reporting and u in reporting:continue
   if ctl(['is-active','--quiet',u],user=user,check=False).returncode:
    if u in reporting:stop_reporting_pinger()
    r=ctl(['start',u],user=user,check=False)
    if r.returncode:errors.append(('user ' if user else '')+'original start '+u)
 for user,keys in [(False,('stopped','system','sockets','timers')),(True,('user_stopped','user','user_sockets'))]:
  units=set(s.get(keys[0],[]))
  for key in keys[1:]:units.update(s.get('original',{}).get(key,[]))
  for u in sorted(units):
   if defer_reporting and u in reporting:continue
   if ctl(['is-active','--quiet',u],user=user,check=False).returncode:errors.append(('user ' if user else '')+'inactive '+u)
 if s.get('containers'):
  observed=run(['docker','ps','-q','--no-trunc'],check=False)
  live=observed.stdout.decode().split()
  for c in s['containers']:
   if observed.returncode or not any(x.startswith(c) for x in live):errors.append('container inactive '+c)
 # Packaging and failure cleanup continue after early service recovery. Keep
 # crash recovery pending until the worker finally restores reporting too.
 s['recovery_complete']=not errors and not defer_reporting
 s['recovery_errors']=errors;s['recovered_at']=datetime.datetime.now(datetime.timezone.utc).isoformat();save(STATE,s)
 return s
def process_snapshot(pid,proc=pathlib.Path('/proc')):
 p=pathlib.Path(proc)/str(pid)
 try:
  fields=(p/'stat').read_text().rsplit(')',1)[1].split()
  return {'pid':int(pid),'starttime':fields[19],'state':fields[0],
          'boot_id':(pathlib.Path(proc)/'sys/kernel/random/boot_id').read_text().strip()}
 except (FileNotFoundError,ProcessLookupError):return None

def discover_hermes_writers(controlled=(),proc=pathlib.Path('/proc')):
 # Require a Hermes CLI/module invocation AND an open Hermes SQLite file.
 # Never signal a whole SSH scope, or guess from a substring in sshd/shell arguments.
 proc=pathlib.Path(proc);found=[]
 for p in sorted((p for p in proc.iterdir() if p.name.isdecimal()),key=lambda p:int(p.name)):
  pid=int(p.name)
  if pid==os.getpid():continue
  before=process_snapshot(pid,proc)
  if before is None:continue
  try:
   argv=[a.decode(errors='replace') for a in (p/'cmdline').read_bytes().split(b'\x00') if a]
   if not argv:continue
   exe=pathlib.Path(argv[0]).name
   runtime=exe=='hermes'
   if exe.startswith('python'):
    runtime=(len(argv)>1 and pathlib.Path(argv[1]).name=='hermes') or any(
     argv[i]=='-m' and argv[i+1] in ('hermes_cli','hermes_cli.main','hermes_cli.gateway','gateway.run')
     for i in range(1,len(argv)-1))
    if not runtime and '-c' in argv:
     # The installed isolated Hermes launcher is python -I -c CODE serve ... .
     # Parse imports/calls, not a substring that a shell or arbitrary script could contain.
     import ast
     try:
      code=ast.parse(argv[argv.index('-c')+1])
      mains={alias.asname or alias.name for node in ast.walk(code) if isinstance(node,ast.ImportFrom)
             and node.module=='hermes_cli.main' for alias in node.names if alias.name=='main'}
      runtime=any(isinstance(node,ast.Call) and isinstance(node.func,ast.Name) and node.func.id in mains for node in ast.walk(code))
     except (SyntaxError,IndexError):runtime=False
   if not runtime:continue
   groups=[line.split(':',2)[2] for line in (p/'cgroup').read_text().splitlines()]
   if any(g==c or g.startswith(c.rstrip('/')+'/') for g in groups for c in controlled):continue
   databases=set()
   for fd in (p/'fd').iterdir():
    try:target=os.readlink(fd)
    except (FileNotFoundError,ProcessLookupError):continue
    clean=target.removesuffix(' (deleted)')
    if clean.startswith('/root/.hermes/') and re.search(r'\.(?:db|sqlite|sqlite3)(?:-wal|-shm)?$',clean):databases.add(target)
   if not databases:continue
   after=process_snapshot(pid,proc)
   if after is None or after['starttime']!=before['starttime']:continue
   found.append(dict(after,cmdline=argv,cgroups=groups,databases=sorted(databases)))
  except (FileNotFoundError,ProcessLookupError):continue
 return found

def same_process(record,current):
 return current is not None and all(record[k]==current[k] for k in ('pid','starttime','boot_id'))

def identity_pidfd(record):
 # Pin the kernel process BEFORE checking /proc; never fall back to os.kill(PID).
 try:fd=os.pidfd_open(record['pid'])
 except ProcessLookupError:return None
 try:
  if same_process(record,process_snapshot(record['pid'])):return fd
 except BaseException:
  os.close(fd);raise
 os.close(fd);return None

def wait_process_state(record,stopped,timeout=5):
 import time
 deadline=time.monotonic()+timeout
 while True:
  current=process_snapshot(record['pid'])
  if not same_process(record,current) or current['state'] in ('Z','X'):return False
  try:
   states=[(p/'stat').read_text().rsplit(')',1)[1].split()[0] for p in (pathlib.Path('/proc')/str(record['pid'])/'task').iterdir()]
  except (FileNotFoundError,ProcessLookupError):continue
  if states and (all(s in ('T','t') for s in states) if stopped else all(s not in ('T','t') for s in states)):return True
  if time.monotonic()>=deadline:raise RuntimeError('Process state verification timed out: '+str(record['pid']))
  time.sleep(0.01)

def pause_unmanaged_hermes(state,controlled=()):
 records=state.setdefault('unmanaged_hermes',[])
 # Re-discover after stopping each generation so forks during discovery cannot escape.
 for attempt in range(5):
  new=[p for p in discover_hermes_writers(controlled) if not any(same_process(r,p) for r in records)]
  if not new:return
  for candidate in new:
   fd=identity_pidfd(candidate)
   if fd is None:continue
   try:
    current=process_snapshot(candidate['pid'])
    if not same_process(candidate,current):continue
    record=dict(candidate,pre_stopped=current['state'] in ('T','t'),resume_required=current['state'] not in ('T','t'),resumed=False)
    records.append(record);save(STATE,state) # Persist intent BEFORE SIGSTOP, including starttime/boot identity.
    if record['resume_required']:signal.pidfd_send_signal(fd,signal.SIGSTOP)
    if not wait_process_state(record,True):record['exited']=True
    save(STATE,state)
   except ProcessLookupError:
    # Exited pinned process is safe; a reused PID is never signalled.
    pass
   finally:os.close(fd)
 raise RuntimeError('Unmanaged Hermes writer discovery did not stabilize')

def resume_unmanaged_hermes(state,errors):
 for record in reversed(state.get('unmanaged_hermes',[])):
  if not record.get('resume_required') or record.get('resumed'):continue
  try:
   fd=identity_pidfd(record)
   if fd is None:record['exited']=True;record['resumed']=True;continue
   try:signal.pidfd_send_signal(fd,signal.SIGCONT)
   finally:os.close(fd)
   if not wait_process_state(record,False):record['exited']=True
   record['resumed']=True
  except ProcessLookupError:record['exited']=True;record['resumed']=True
  except Exception as exc:errors.append('Hermes resume '+str(record['pid'])+': '+str(exc))
  finally:save(STATE,state)

def validate_quiescence(state,controlled=()):
 for key,user in [('frozen',False),('user_frozen',True)]:
  for unit in state.get(key,[]):
   observed=ctl(['show',unit,'--property=FreezerState','--value'],user=user,check=False)
   if observed.returncode or observed.stdout.decode().strip()!='frozen':raise RuntimeError('Service not frozen: '+unit)
 records=state.get('unmanaged_hermes',[])
 for candidate in discover_hermes_writers(controlled):
  if not any(same_process(record,candidate) for record in records):raise RuntimeError('Untracked Hermes writer: '+str(candidate['pid']))
 for record in records:
  wait_process_state(record,True,timeout=0) # False means exited/replaced; no longer a writer.

def sqlite_native_copy(source,dest,stage):
 # SQLite may rewrite/delete sidecars even on a mode=ro connection: never open live DBs.
 import tempfile
 source=pathlib.Path(source);dest=pathlib.Path(dest)
 with tempfile.TemporaryDirectory(prefix='.sqlite-scratch-',dir=stage) as scratch:
  copied=pathlib.Path(scratch)/source.name
  for suffix in ('','-wal','-shm'):
   original=pathlib.Path(str(source)+suffix);target=pathlib.Path(str(copied)+suffix)
   try:fd=os.open(original,os.O_RDONLY|os.O_NOFOLLOW|os.O_NOATIME)
   except FileNotFoundError:
    if not suffix:raise
    continue
   with os.fdopen(fd,'rb') as inp:
    if not stat.S_ISREG(os.fstat(inp.fileno()).st_mode):raise RuntimeError('Nonregular SQLite source: '+str(original))
    with target.open('wb') as out:shutil.copyfileobj(inp,out)
  src=out=None
  try:
   src=sqlite3.connect(copied.as_uri()+'?mode=ro',uri=True,timeout=20)
   out=sqlite3.connect(dest)
   try:src.backup(out)
   except sqlite3.DatabaseError as exc:
    if getattr(exc,'sqlite_errorcode',None)!=sqlite3.SQLITE_NOTADB:raise
    # Confirm the rejection belongs to the source, not a bad native destination.
    try:src.execute('PRAGMA schema_version').fetchone()
    except sqlite3.DatabaseError as source_exc:
     if getattr(source_exc,'sqlite_errorcode',None)==sqlite3.SQLITE_NOTADB:return None
     raise
    raise
   checks=[r[0] for r in out.execute('PRAGMA integrity_check')]
   if checks!=['ok']:raise RuntimeError('SQLite integrity check failed: '+str(source))
   return checks
  finally:
   if out is not None:out.close()
   if src is not None:src.close()

def allocate_stage(base,now=None):
 # Caller holds workflow flock. Atomically reserve a timestamp without touching old attempts.
 base=pathlib.Path(base);now=now or datetime.datetime.now(datetime.timezone.utc)
 while True:
  stamp=now.strftime('%Y%m%dT%H%M%SZ');name='vps-full-'+stamp+'.tar';stage=base/('staging-'+stamp)
  occupied=[base/'downloads'/(name+suffix) for suffix in ('','.partial','.failed')]
  occupied.extend([base/'metadata'/(name+suffix) for suffix in ('.json','.sha256','.logs')])
  if not any(p.exists() or p.is_symlink() for p in occupied):
   try:stage.mkdir();return stamp,name,stage
   except FileExistsError:pass
  now+=datetime.timedelta(seconds=1)

def load_attempt_identity():
 # Exact attempt identity persisted before work; recovery trusts only this.
 try:
  state_path=globals().get('STATE')
  if state_path is None:return None
  state_path=pathlib.Path(state_path)
  data=json.loads(state_path.read_text()) if state_path.exists() else {}
  identity=data.get('attempt')
  if isinstance(identity,dict) and re.fullmatch(r'[0-9]{8}T[0-9]{6}Z',str(identity.get('stamp',''))) \
     and re.fullmatch(r'vps-full-[0-9]{8}T[0-9]{6}Z\.tar',str(identity.get('name',''))):return identity
 except (OSError,ValueError,TypeError):return None
 return None

def backup_mount_paths():
 try:
  return {pathlib.Path(re.sub(r'\\([0-7]{3})',lambda m:chr(int(m.group(1),8)),line.split()[4]))
          for line in pathlib.Path('/proc/self/mountinfo').read_text().splitlines()}
 except (OSError,ValueError,IndexError) as exc:raise RuntimeError('cannot inspect mounts') from exc

def open_safe_directory(path):
 fd=os.open('/',os.O_RDONLY|os.O_DIRECTORY|os.O_CLOEXEC)
 try:
  for part in pathlib.Path(path).absolute().parts[1:]:
   child=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=fd)
   os.close(fd);fd=child
  return fd
 except BaseException:os.close(fd);raise

def _stage_entries(directory,dev,owner_uid):
 # Inspect the complete tree before diagnostics or deletion; bind mounts count.
 entries=[];mounts=backup_mount_paths()
 def visit(current):
  st=current.lstat()
  if current in mounts or st.st_dev!=dev:raise RuntimeError('mount crossing inside stage')
  kind='dir' if stat.S_ISDIR(st.st_mode) else 'link' if stat.S_ISLNK(st.st_mode) else 'file' if stat.S_ISREG(st.st_mode) else None
  if kind is None or st.st_uid!=owner_uid:raise RuntimeError('unsafe stage entry')
  entries.append((current,kind,st.st_size,st.st_mtime_ns,st.st_dev,st.st_ino))
  if kind=='dir':
   fd=open_safe_directory(current)
   try:
    if os.fstat(fd).st_ino!=st.st_ino:raise RuntimeError('stage directory changed')
    for name in sorted(os.listdir(fd)):visit(current/name)
   finally:os.close(fd)
 visit(pathlib.Path(directory))
 return entries

def stage_handles(entries):
 # Pin parents and reject all symlink/inode swaps before changing content.
 root=entries[0][0];handles={root.parent:open_safe_directory(root.parent)}
 try:
  for path,kind,size,mtime,dev,ino in entries:
   info=os.stat(path.name,dir_fd=handles[path.parent],follow_symlinks=False)
   if (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns)!=(dev,ino,size,mtime):raise RuntimeError('stage entry changed')
   if path in backup_mount_paths():raise RuntimeError('stage mount changed')
   if kind=='dir':
    fd=os.open(path.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=handles[path.parent])
    if os.fstat(fd).st_ino!=ino:os.close(fd);raise RuntimeError('stage directory changed')
    handles[path]=fd
  return handles
 except BaseException:
  for fd in handles.values():os.close(fd)
  raise

def remove_stage_tree(stage,root,owner_uid,log_action,entries=None):
 stage=pathlib.Path(stage);root=pathlib.Path(root)
 if stage.parent!=root:raise RuntimeError('stage is not a direct child')
 entries=entries or _stage_entries(stage,root.lstat().st_dev,owner_uid)
 handles=stage_handles(entries);removed=[]
 try:
  log_action('staging',str(stage),sum(e[2] for e in entries if e[1]!='dir'),'BEGIN own attempt stage cleanup')
  for path,kind,size,mtime,dev,ino in reversed(entries):
   info=os.stat(path.name,dir_fd=handles[path.parent],follow_symlinks=False)
   if (info.st_dev,info.st_ino)!=(dev,ino) or (kind!='dir' and (info.st_size,info.st_mtime_ns)!=(size,mtime)):raise RuntimeError('stage changed during cleanup')
   if path in backup_mount_paths():raise RuntimeError('mount appeared during cleanup')
   if kind=='dir':os.rmdir(path.name,dir_fd=handles[path.parent])
   else:
    os.unlink(path.name,dir_fd=handles[path.parent]);removed.append(str(path))
    log_action('staging',str(path),size,'stale attempt stage removed')
 finally:
  for fd in handles.values():os.close(fd)
 return removed

def retain_failure_diagnostics(wf,stage,stamp,owner_uid,entries=None):
 # Destination is a fresh, exclusive directory; read sources via pinned handles.
 stage=pathlib.Path(stage);wf=pathlib.Path(wf)
 entries=entries or _stage_entries(stage,stage.lstat().st_dev,owner_uid)
 handles=stage_handles(entries);wf_fd=open_safe_directory(wf)
 destination=wf/('attempt-'+stamp+'-diagnostics')
 try:
  base_name=destination.name
  for retry in range(1024):
   destination=wf/(base_name+('-retry'+str(retry) if retry else ''))
   try:
    os.mkdir(destination.name,mode=0o700,dir_fd=wf_fd)
    break
   except FileExistsError:
    previous=os.stat(destination.name,dir_fd=wf_fd,follow_symlinks=False)
    if (not stat.S_ISDIR(previous.st_mode) or previous.st_uid!=owner_uid
        or previous.st_dev!=os.fstat(wf_fd).st_dev or destination in backup_mount_paths()):
     raise RuntimeError('unsafe existing diagnostics destination')
  else:raise RuntimeError('too many diagnostics recovery retries')
  out_fd=os.open(destination.name,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=wf_fd)
  try:
   # Flat numbered diagnostic copies avoid recreating untrusted path components.
   index=[]
   for path,kind,size,mtime,dev,ino in entries:
    if kind!='file' or stage/'documentation' not in path.parents:continue
    source_fd=os.open(path.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=handles[path.parent])
    with os.fdopen(source_fd,'rb') as source:
     info=os.fstat(source.fileno())
     if (info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns)!=(dev,ino,size,mtime):raise RuntimeError('diagnostic changed')
     name=path.name if path.parent==stage/'documentation' else str(len(index))+'-'+path.name
     fd=os.open(name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=out_fd)
     with os.fdopen(fd,'wb') as target:shutil.copyfileobj(source,target)
     index.append({'source':str(path.relative_to(stage/'documentation')),'copy':name})
   fd=os.open('diagnostics-index.json',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=out_fd)
   with os.fdopen(fd,'w') as target:json.dump(index,target)
  finally:os.close(out_fd)
 finally:
  os.close(wf_fd)
  for fd in handles.values():os.close(fd)
 return destination

def cleanup_attempt_stage(root,wf,identity,log_action=None,retain=True,owner_uid=0):
 # All callers hold workflow and packaging locks; recovery takes them before
 # examining the identity, so a live attempt is never cleaned. Only this stamp.
 log_action=log_action or (lambda *args,**kwargs:None);removed=[]
 if not isinstance(identity,dict):return removed
 stamp=identity.get('stamp');name=identity.get('name')
 if not isinstance(stamp,str) or not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z',stamp):return removed
 if name!='vps-full-'+stamp+'.tar':return removed
 root=pathlib.Path(root);wf=pathlib.Path(wf);stage=root/('staging-'+stamp)
 if identity.get('root') is not None and pathlib.Path(identity['root'])!=root:return removed
 try:
  root_fd=open_safe_directory(root);os.close(root_fd)
  wf_fd=open_safe_directory(wf);os.close(wf_fd)
  downloads=root/'downloads';downloads_fd=open_safe_directory(downloads)
  try:
   if downloads in backup_mount_paths() or wf in backup_mount_paths():raise RuntimeError('mounted cleanup parent')
   root_st=root.lstat()
   if stage.exists() or stage.is_symlink():
    stage_st=stage.lstat()
    if not stat.S_ISDIR(stage_st.st_mode) or stage_st.st_uid!=owner_uid:return removed
    marker=stage/'workflow-marker.json'
    stage_fd=open_safe_directory(stage)
    try:fd=os.open(marker.name,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=stage_fd)
    finally:os.close(stage_fd)
    with os.fdopen(fd) as handle:
     info=os.fstat(handle.fileno())
     if not stat.S_ISREG(info.st_mode) or info.st_uid!=owner_uid:return removed
     marker_data=json.load(handle)
    if not isinstance(marker_data,dict) or marker_data.get('workflow')!='vps-full-backup' or marker_data.get('stamp')!=stamp:return removed
    entries=_stage_entries(stage,root_st.st_dev,owner_uid)
    if retain:retain_failure_diagnostics(wf,stage,stamp,owner_uid,entries)
    removed.extend(remove_stage_tree(stage,root,owner_uid,log_action,entries))
   for suffix in ('.partial','.failed'):
    artifact=downloads/(name+suffix)
    try:info=os.stat(artifact.name,dir_fd=downloads_fd,follow_symlinks=False)
    except FileNotFoundError:continue
    if (artifact in backup_mount_paths() or not stat.S_ISREG(info.st_mode)
        or info.st_uid!=owner_uid or info.st_dev!=root_st.st_dev):continue
    log_action('staging',str(artifact),info.st_size,'BEGIN own attempt artifact cleanup')
    check=os.stat(artifact.name,dir_fd=downloads_fd,follow_symlinks=False)
    if (check.st_dev,check.st_ino,check.st_size,check.st_mtime_ns)!=(info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns):raise RuntimeError('artifact changed')
    os.unlink(artifact.name,dir_fd=downloads_fd);removed.append(str(artifact))
    log_action('staging',str(artifact),info.st_size,'leftover attempt artifact removed')
  finally:os.close(downloads_fd)
 except (OSError,ValueError,RuntimeError) as exc:
  log_action('staging',str(stage),-1,'stage cleanup refused: '+str(exc))
 return removed

def cleanup_stale_attempt(notify=None):
 # Recovery CLI entry point: the caller already holds the workflow lock
 # nonblocking, so an active backup is never raced. The packaging lock is held
 # for the whole cleanup; a held lock means other writers are still active.
 notify=notify or note
 identity=load_attempt_identity()
 if not identity:return []
 base=pathlib.Path(globals().get('BASE','/srv/vps-backups'))
 if identity.get('root')!=str(base):return []
 wf=pathlib.Path(globals().get('WF',base/'workflow'))
 stamp=identity['stamp'];name=identity['name']
 candidates=[base/('staging-'+stamp),base/'downloads'/(name+'.partial'),base/'downloads'/(name+'.failed')]
 if not any(p.exists() or p.is_symlink() for p in candidates):return []
 lock=acquire_packaging_lock(notify)
 try:return cleanup_attempt_stage(base,wf,identity,log_cleanup_action,retain=True)
 finally:release_packaging_lock(lock,notify)

def classify_mounts(mounts,containers,volumes,info,containerd_root,output):
 # Overlay views are redundant only with proven Docker identity and captured backing storage.
 virtual={'tmpfs','devtmpfs','devpts','sysfs','securityfs','cgroup2','pstore','bpf','configfs','proc','autofs','tracefs','mqueue','hugetlbfs','debugfs','fusectl','binfmt_misc','nsfs'}
 roots=['/','/boot','/boot/efi'];overlays=[];backing=[]
 docker_root=info['DockerRootDir'];backing.extend([docker_root,containerd_root])
 by_id={c['Id']:c for c in containers}
 for m in mounts:
  if m['fstype'] in virtual or m['target'] in roots:continue
  target=m['target'];cid=pathlib.Path(target).name
  if (m['fstype']!='overlay' or info.get('Driver')!='overlayfs'
      or ['driver-type','io.containerd.snapshotter.v1'] not in info.get('DriverStatus',[])
      or target!=docker_root.rstrip('/')+'/rootfs/overlayfs/'+cid
      or not re.fullmatch('[0-9a-f]{64}',cid) or cid not in by_id):
   raise RuntimeError('Unexpected persistent mounts; refuse silent omission: '+target)
  opts=dict(x.split('=',1) for x in m['options'].split(',') if '=' in x)
  if not all(opts.get(k) for k in ('lowerdir','upperdir','workdir')):raise RuntimeError('Unverified Docker overlay options: '+target)
  paths=opts['lowerdir'].split(':')+[opts['upperdir'],opts['workdir']]
  prefix=containerd_root.rstrip('/')+'/io.containerd.snapshotter.v1.overlayfs/snapshots/'
  if (any(not re.fullmatch(re.escape(prefix)+r'[0-9]+/fs',p) for p in paths[:-1])
      or not re.fullmatch(re.escape(prefix)+r'[0-9]+/work',paths[-1])
      or pathlib.Path(opts['upperdir']).parent!=pathlib.Path(opts['workdir']).parent):raise RuntimeError('Unverified Docker overlay backing: '+target)
  backing.extend(paths);overlays.append(target)
 if {m['target'] for m in mounts if m['fstype'] not in virtual and m['target'] not in overlays}!=set(roots):
  raise RuntimeError('Unexpected persistent mounts; required root/boot/efi missing')
 for c in containers:
  for m in c.get('Mounts',[]):
   if m['Type'] in ('bind','volume'):backing.append(m['Source'])
   elif m['Type']!='tmpfs':raise RuntimeError('Unknown Docker mount storage type')
 for v in volumes:
  if v.get('Driver')!='local' or v.get('Options'):raise RuntimeError('Unverified Docker volume storage: '+v['Name'])
  backing.append(v['Mountpoint'])
 for raw in backing:
  p=pathlib.Path(raw)
  if not p.is_absolute() or '..' in p.parts:raise RuntimeError('Unverified backing path: '+raw)
  resolved=str(p.resolve())
  if resolved==output or resolved.startswith(output.rstrip('/')+'/'):raise RuntimeError('Backing path excluded by workflow: '+raw)
  covering=[m for m in mounts if resolved==m['target'] or resolved.startswith(m['target'].rstrip('/')+'/')]
  owner=max(covering,key=lambda m:len(m['target']))
  if owner['target'] not in roots:raise RuntimeError('Backing path not on captured persistent mount: '+raw)
 return {'roots':roots,'docker_overlays':overlays,'backing_paths':sorted(set(backing)),
         'exclusions':[m['target'] for m in mounts if m['target'] not in roots]}

# One policy block; concrete paths are resolved by scan_manifest for all consumers.
REBUILDABLE_EXCLUSIONS = {
 'node_modules_under': ('root', 'srv/codex'),
 'work_clones_under': 'srv/codex/projects',
}

def note(message):
 line=datetime.datetime.now(datetime.timezone.utc).isoformat()+' '+message+'\n'
 log=globals().get('_backup_log')
 if log is not None and not log.closed:log.write(line)
 else:
  sys.stderr.write(line);sys.stderr.flush()
  globals().setdefault('_early_notes',[]).append(line)

# Rule G log schema, implemented here with stdlib only (no import from the
# separate disk-cleanup module). One line per action:
#   <Asia/Jerusalem ISO timestamp> [DRYRUN] <rule> <path> size=<bytes|unknown> <reason>
# The cleanup module uses the identical schema; keep both in sync.
def jerusalem_now():
 try:return datetime.datetime.now(zoneinfo.ZoneInfo('Asia/Jerusalem'))
 except Exception:return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=2)))

def cleanup_log_line(rule,path,size,reason,dry_run=False):
 stamp=jerusalem_now().isoformat(timespec='seconds')
 shown=str(size) if type(size) is int and size>=0 else 'unknown'
 return f"{stamp} {'DRYRUN ' if dry_run else ''}{rule} {path} size={shown} {reason}\n"

def log_cleanup_action(rule,path,size,reason,dry_run=False,log_path=None):
 line=cleanup_log_line(rule,path,size,reason,dry_run)
 destination=pathlib.Path(log_path or os.environ.get('DISK_CLEANUP_LOG','/var/log/disk-cleanup.log'))
 fd=os.open(destination,os.O_APPEND|os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
 with os.fdopen(fd,'a') as handle:
  info=os.fstat(handle.fileno())
  if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_uid!=os.geteuid():raise RuntimeError('unsafe cleanup log')
  handle.write(line);handle.flush();os.fsync(handle.fileno())
 if dry_run:sys.stdout.write(line);sys.stdout.flush()
 return line

def acquire_packaging_lock(notify):
 path=os.environ.get('VPS_BACKUP_PACKAGING_LOCK','/run/lock/vps-backup-packaging.lock')
 timeout=float(os.environ.get('VPS_BACKUP_PACKAGING_WAIT_SECONDS','1500'))
 if not math.isfinite(timeout) or timeout<0:raise ValueError('Invalid VPS_BACKUP_PACKAGING_WAIT_SECONDS')
 fd=os.open(path,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC,0o600)
 handle=os.fdopen(fd,'r+')
 try:
  st=os.fstat(fd)
  if not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o600 or st.st_nlink!=1:
   raise RuntimeError('Packaging lock must be a root-owned regular file with mode 0600 and one link')
  started=time.monotonic();notify(f'Waiting for exclusive packaging lock {path}; timeout {timeout:g}s')
  while True:
   try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);break
   except BlockingIOError:
    elapsed=time.monotonic()-started
    if elapsed>=timeout:
     notify(f'Packaging lock timeout after {elapsed:.3f}s')
     raise TimeoutError('Timed out waiting for active ocdev jobs before staging/quiescence')
    time.sleep(min(0.05,timeout-elapsed))
  notify(f'Acquired exclusive packaging lock after {time.monotonic()-started:.3f}s')
  return handle
 except BaseException:
  handle.close();raise

def release_packaging_lock(handle,notify):
 if not handle.closed:
  fcntl.flock(handle,fcntl.LOCK_UN);handle.close()
  notify('Released exclusive packaging lock')

def read_clone_git(path,*args):
 r=sp.run(['git','--no-optional-locks','-c','core.fsmonitor=false','-C',str(path),*args],
          stdout=sp.PIPE,stderr=sp.PIPE,env=dict(os.environ,GIT_OPTIONAL_LOCKS='0'),timeout=20)
 if r.returncode:raise ValueError('Git validation failed')
 return r.stdout

def git_object_file(relative):
 return bool(re.fullmatch(r'objects/(?:[0-9a-f]{2}/[0-9a-f]{38}|pack/pack-[0-9a-f]{40}\.(?:pack|idx|rev|bitmap))',relative))

def clone_reconstruction(path):
 # Preserve every accepted non-payload Git file, including reflog annotations,
 # index extensions and packed-ref comments. Commit reachability cannot rebuild
 # these bytes. Only fsck-verified object payloads are reconstructed remotely.
 metadata={}
 for directory,_,files in os.walk(path/'.git',followlinks=False,onerror=walk_error):
  for name in files:
   item=pathlib.Path(directory)/name;relative=str(item.relative_to(path/'.git'))
   if git_object_file(relative) and not relative.endswith(('.rev','.bitmap')):continue
   fd=os.open(item,os.O_RDONLY|os.O_NOFOLLOW)
   with os.fdopen(fd,'rb') as source:
    info=os.fstat(source.fileno())
    if not stat.S_ISREG(info.st_mode):raise ValueError('Nonregular Git metadata')
    metadata[relative]={'data_base64':base64.b64encode(source.read()).decode('ascii'),
                        'mode':stat.S_IMODE(info.st_mode),'uid':info.st_uid,'gid':info.st_gid,
                        'mtime_ns':info.st_mtime_ns}
 return {'path':str(path),'head':(path/'.git/HEAD').read_text(),
         'commit':read_clone_git(path,'rev-parse','HEAD').decode().strip(),
         'refs':read_clone_git(path,'show-ref').decode().splitlines(),
         'config':(path/'.git/config').read_text(),'git_metadata':metadata}


def rebuildable_git_metadata(path,refs):
 # Only pristine clone metadata qualifies. Unknown files, custom hooks and
 # unrecognized object storage may contain unique data: keep the whole clone.
 gitdir=path/'.git';refpaths={os.fsdecode(ref) for ref in refs}
 allowed={'HEAD','config','description','index','packed-refs'}
 directories={'objects','objects/info','objects/pack','refs','refs/heads','refs/remotes',
              'refs/tags','logs','logs/refs','logs/refs/heads','logs/refs/remotes','branches','hooks','info'}
 for ref in refpaths:
  directories.update(str(p) for p in pathlib.Path(ref).parents if str(p)!='.')
  directories.update('logs/'+str(p) for p in pathlib.Path(ref).parents if str(p)!='.')
 templates=pathlib.Path('/usr/share/git-core/templates')
 for directory,dirs,files in os.walk(gitdir,followlinks=False,onerror=walk_error):
  for name in dirs+files:
   item=pathlib.Path(directory)/name;relative=str(item.relative_to(gitdir))
   if item.is_symlink():return False
   if item.is_dir():
    if relative not in directories and not re.fullmatch(r'objects/[0-9a-f]{2}',relative):return False
    continue
   if relative in ('description','info/exclude') or relative.startswith('hooks/'):
    template=templates/relative
    if not template.is_file() or item.read_bytes()!=template.read_bytes():return False
   elif relative in allowed or relative in refpaths or relative=='logs/HEAD' or (relative.startswith('logs/') and relative[5:] in refpaths):continue
   elif git_object_file(relative):continue
   else:return False
 return True

def rebuildable_clone(path):
 # Fail closed: no network/fetch, index refresh, or writes. Remote-tracking refs
 # prove only what was fetched locally, not that a remote still retains it.
 path=pathlib.Path(path)
 if path.is_symlink() or not (path/'.git').is_dir() or (path/'.git').is_symlink():return False,'not a standalone Git clone'
 def git(*args):return read_clone_git(path,*args)
 try:
  if pathlib.Path(os.fsdecode(git('rev-parse','--show-toplevel')).strip()).resolve()!=path.resolve():return False,'Git root differs'
  if git('rev-parse','--is-shallow-repository').strip()!=b'false':return False,'shallow clone'
  if git('status','--porcelain=v1','--untracked-files=all','--ignored=matching'):return False,'dirty, untracked or ignored content'
  staged=git('ls-files','--stage')
  if staged.startswith(b'160000 ') or b'\n160000 ' in staged:return False,'submodule content'
  if git('for-each-ref','--format=%(refname)','refs/stash'):return False,'stash exists'
  if git('for-each-ref','--format=%(refname)','refs/tags'):return False,'tags may contain unpublished metadata'
  refs=git('for-each-ref','--format=%(refname)','refs').splitlines()
  if any(not r.startswith((b'refs/heads/',b'refs/remotes/',b'refs/tags/')) for r in refs):return False,'extra local refs'
  if not rebuildable_git_metadata(path,refs):return False,'custom or unrecognized Git metadata'
  if not git('remote'):return False,'no configured remote'
  # Every commit reachable through HEAD, local branches or reflogs must be
  # represented remotely. Tags are retained conservatively above; fsck below
  # also rejects dangling objects that are absent from refs/reflogs.
  if git('rev-list','HEAD','--branches','--tags','--reflog','--not','--remotes'):return False,'local-only commits'
  if not git('for-each-ref','--format=%(refname)','refs/remotes'):return False,'no remote-tracking refs'
  # Linked worktrees and alternates depend on state outside this directory.
  if (path/'.git/worktrees').exists() or (path/'.git/objects/info/alternates').exists():return False,'external Git storage/worktrees'
  if any(line[:1].islower() or line[:1]==b'S' for line in git('ls-files','-v').splitlines()):return False,'hidden index changes'
  if git('fsck','--full','--unreachable','--no-progress'):return False,'unreachable Git objects'
  return True,'pristine clone; all commits represented in local remote-tracking refs'
 except (OSError,ValueError,sp.TimeoutExpired):return False,'Git state could not be verified'

def walk_error(exc):
 raise exc

def resolve_rebuildable_exclusions(root,notify=None):
 notify=notify or note
 root=pathlib.Path(root);paths=[];kept=[];clones=[]
 for relative in REBUILDABLE_EXCLUSIONS['node_modules_under']:
  base=root/relative
  if not base.exists():continue
  for directory,dirs,_ in os.walk(base,followlinks=False,onerror=walk_error):
   for name in dirs[:]:
    if name=='node_modules':paths.append(str(pathlib.Path(directory)/name));dirs.remove(name)
 for path in sorted((root/REBUILDABLE_EXCLUSIONS['work_clones_under']).glob('*-work')):
  if not path.is_dir() or path.is_symlink():
   kept.append({'path':str(path),'reason':'not a standalone directory'});continue
  clean,reason=rebuildable_clone(path)
  if clean:
   paths.append(str(path))
   # Preserve reconstruction metadata inside the backup, without logging URLs
   # or configuration values (which may contain credentials).
   clones.append(clone_reconstruction(path))
  else:kept.append({'path':str(path),'reason':reason})
 for item in kept:notify('WARNING keeping work clone '+item['path']+': '+item['reason'])
 return sorted(set(paths)),kept,clones

def validate_rebuildable_clones(exclusions):
 for clone in exclusions.get('rebuildable_work_clones',[]):
  value=clone['path'];clean,reason=rebuildable_clone(pathlib.Path(value))
  if not clean:raise RuntimeError('Excluded work clone changed during capture: '+value+': '+reason)
  if clone_reconstruction(pathlib.Path(value))!=clone:
   raise RuntimeError('Excluded work clone reconstruction metadata changed during capture: '+value)

def filesystem_exclusions(root,exclusions):
 # Literal paths feed BOTH manifest pruning/byte accounting and GNU tar.
 paths=exclusions['mounts']+[exclusions['workflow_directory'],'/boot','/boot/efi']
 paths+=exclusions['previous_backup_archives']+exclusions['runtime_sockets']
 paths+=exclusions.get('rebuildable_paths',[])
 return sorted({x for x in paths if x!=root and x.startswith(root.rstrip('/')+'/')})

def rebuildable_restore_text(exclusions):
 return ('\n## Rebuildable directories omitted from the root filesystem archive\n'
         'All node_modules directories under /root and /srv/codex are reinstallable dependencies: '
         'run npm ci (or the project lockfile package manager) from the retained project. '
         '/srv/codex/projects/*-work is omitted only for verified clean standalone Git clones '
         'with pristine standard Git metadata and no untracked/ignored files, hidden index changes, tags, stash, submodules or local-only commits. '
         'Recreate these with git clone using the remote URL and branch in exclusions.json rebuildable_work_clones config/head/commit/refs fields, then check out the required branch/commit '
         'and run npm ci or uv sync as appropriate. The git_metadata field preserves every accepted non-payload .git file, '
         'including all ref/HEAD logs, index and packed-ref annotations: decode data_base64 into its relative .git path '
         'in the recreated clone, restoring recorded mode/uid/gid/mtime_ns. Object payloads come from the remote. '
         'This metadata can contain credentials and unique notes; keep it private. Remote availability is not guaranteed by local tracking refs. '
         'Dirty, unpushed, non-Git or uncertain work trees stay archived with warnings. '
         'No package caches (including /root/.hermes/cache/uv), outputs, reports, logs or DB/dump directories '
         'are excluded by this policy. Exact resolved paths and retained-clone reasons are in exclusions.json.\n'
         +'\n'.join('- '+p for p in exclusions.get('rebuildable_paths',[]))+'\n')

def scan_manifest(roots,exclusions):
 expected={};occupied=0;seen_inodes=set()
 exclusions['rebuildable_paths'],exclusions['kept_work_clones'],exclusions['rebuildable_work_clones']=resolve_rebuildable_exclusions(roots[0])
 for root in roots:
  entries=[];rootdev=os.lstat(root).st_dev
  blocked=set(filesystem_exclusions(root,exclusions))|set(roots[1:])
  blocked.discard(root)
  for d,dirs,files in os.walk(root,topdown=True,followlinks=False,onerror=walk_error):
   dirs[:]=[n for n in dirs if str(pathlib.Path(d)/n) not in blocked and (os.path.islink(pathlib.Path(d)/n) or os.lstat(pathlib.Path(d)/n).st_dev==rootdev)]
   for p in [pathlib.Path(d)]+[pathlib.Path(d)/n for n in dirs+files]:
    if str(p) in blocked:continue
    st=p.lstat();rel=str(p.relative_to(root)) if str(p)!=root else '.'
    if stat.S_ISSOCK(st.st_mode):exclusions['runtime_sockets'].append(str(p));continue
    isarchive=p.name.endswith(('.gz','.zst','.zip','.xz','.tgz','.tar','.bz2'))
    backup_directory=any(part.lower() in ('backup','backups') for part in p.parts)
    backup_archive_name=bool(re.fullmatch(r'(?:backup(?:[-_.].+)?|vps-full-[0-9]{8}T[0-9]{6}Z)\.(?:tar(?:\.(?:gz|zst|xz|bz2))?|tgz|zip)',p.name,re.I))
    if stat.S_ISREG(st.st_mode) and isarchive and (backup_directory or backup_archive_name):
     exclusions['previous_backup_archives'].append(str(p));continue
    entries.append(rel)
    # Allocated disk blocks, not apparent file lengths; shared inodes count once.
    inode=(st.st_dev,st.st_ino)
    if inode not in seen_inodes:
     occupied+=st.st_blocks*512;seen_inodes.add(inode)
  expected[root]=sorted(set(entries))
 for key in ('runtime_sockets','previous_backup_archives'):exclusions[key]=sorted(set(exclusions[key]))
 return expected,occupied

def running_containerd_root():
 # Refuse non-default daemon invocation; config dump must describe the running daemon.
 daemons=[p for p in pathlib.Path('/proc').iterdir() if p.name.isdecimal() and (p/'comm').exists() and (p/'comm').read_text().strip()=='containerd']
 if len(daemons)!=1 or (daemons[0]/'cmdline').read_bytes().split(b'\x00')[:-1]!=[b'/usr/bin/containerd']:raise RuntimeError('Unverified running containerd configuration')
 import tomllib
 return tomllib.loads(run(['containerd','config','dump']).stdout.decode())['root']

def measure_space(mount_plan):
 mount_exclusions=mount_plan['exclusions']
 exclusions={'mounts':mount_exclusions,'workflow_directory':str(BASE),'previous_backup_archives':[],'runtime_sockets':[]}
 roots=['/','/boot','/boot/efi'];expected,occupied=scan_manifest(roots,exclusions)
 free=shutil.disk_usage(BASE).free
 return roots,exclusions,expected,occupied,free

GIB=10*1024**3  # fixed headroom; a successful tar needs ~2x bytes at peak.

def space_requirement(metadata):
 # One selector for both the read-only preflight and the in-flow guard. The
 # newest sidecar is chosen by its embedded backup timestamp/name, never by
 # filesystem mtime. Historical metadata stays valid after the Mac deletes the
 # tar: only the sidecar's own bytes field sizes the next backup.
 metadata=pathlib.Path(metadata);valid=[]
 for sidecar in metadata.glob('vps-full-*.tar.json'):
  try:
   if sidecar.is_symlink() or not stat.S_ISREG(sidecar.lstat().st_mode):continue
   if not re.fullmatch(r'vps-full-[0-9]{8}T[0-9]{6}Z\.tar\.json',sidecar.name):continue
   record=json.loads(sidecar.read_text())
   if not isinstance(record,dict) or record.get('status')!='success':continue
   name=record.get('filename')
   if not isinstance(name,str) or not re.fullmatch(r'vps-full-[0-9]{8}T[0-9]{6}Z\.tar',name):continue
   if sidecar.name!=name+'.json':continue
   size=record.get('bytes')
   if type(size) is not int or size<=0:continue  # bool and nonpositive bytes are invalid
   valid.append((name,size))
  except (OSError,ValueError,TypeError):continue  # corrupt sidecars are skipped, never fatal
 if not valid:
  return {'basis':'occupied-fallback','last_tar_name':None,'last_tar_bytes':None,
          'estimated_peak':None,'headroom':None}
 name,size=max(valid,key=lambda pair:pair[0])
 return {'basis':'newest-sidecar','last_tar_name':name,'last_tar_bytes':size,
         'estimated_peak':2*size,'headroom':GIB}

def space_report(occupied,free,metadata,requirement=None):
 if requirement is None:requirement=space_requirement(metadata)
 if requirement['basis']=='newest-sidecar':required=requirement['estimated_peak']+requirement['headroom']
 else:required=occupied
 return {'free_bytes':free,'occupied_disk_bytes':occupied,'required_bytes':required,
         'sufficient':free>=required,
         'basis':requirement['basis'],'last_tar_name':requirement['last_tar_name'],
         'last_tar_bytes':requirement['last_tar_bytes'],
         'estimated_peak':requirement['estimated_peak'],'headroom':requirement['headroom']}

def space_preflight():
 # Admission needs a size estimate, not the coverage manifest. Keep the full
 # mount classification/manifest checks in the backup flow before quiescence.
 started=time.monotonic()
 requirement=space_requirement(BASE/'metadata')
 selected=time.monotonic()
 if requirement['basis']=='occupied-fallback':
  # With no usable estimate, retain the established strict coverage measure.
  # Never relax the space rule or treat missing metadata as a zero-byte tar.
  mounts=json.loads(run(['findmnt','-J','-l','-o','TARGET,SOURCE,FSTYPE,OPTIONS']).stdout)['filesystems']
  ids=run(['docker','ps','-aq','--no-trunc']).stdout.decode().split()
  containers=json.loads(run(['docker','inspect']+ids).stdout) if ids else []
  vols=run(['docker','volume','ls','-q']).stdout.decode().split()
  volumes=json.loads(run(['docker','volume','inspect']+vols).stdout) if vols else []
  docker_info=json.loads(run(['docker','info','--format','{{json .}}']).stdout)
  mount_plan=classify_mounts(mounts,containers,volumes,docker_info,running_containerd_root(),str(BASE))
  _,_,_,occupied,free=measure_space(mount_plan)
  occupied_basis='manifest-blocks'
 else:
  usage=shutil.disk_usage(BASE)
  occupied,free=usage.used,usage.free
  occupied_basis='filesystem-used'
 measured=time.monotonic()
 result=space_report(occupied,free,BASE/'metadata',requirement)
 result['occupied_basis']=occupied_basis
 result['timings_seconds']={'metadata':selected-started,'measurement':measured-selected,
                            'total':measured-started}
 return result

if len(sys.argv)>1 and sys.argv[1]=='recover':
 with open(WF/'lock','a') as recovery_lock:
  # Nonblocking: never race an active workflow that still writes its stage.
  fcntl.flock(recovery_lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  result=recover()
  cleanup_stale_attempt(note)  # killed/timeout attempts, guarded by identity.
  sys.exit(1 if result.get('recovery_errors') else 0)

if len(sys.argv)>1 and sys.argv[1]=='space-preflight':
 try:
  result=space_preflight()
 except Exception as e:
  print(json.dumps({'error':str(e),'sufficient':False}));sys.exit(1)
 print(json.dumps(result));sys.exit(0 if result['sufficient'] else 10)

lock=open(WF/'lock','w');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
# Lock timeout leaves recovery state untouched and allocates no stage.
packaging_lock=acquire_packaging_lock(note)
stamp,name,stage=allocate_stage(BASE)
(stage/'workflow-marker.json').write_text(json.dumps({'workflow':'vps-full-backup','stamp':stamp}));meta=stage/'documentation';meta.mkdir();downloads=BASE/'downloads';downloads.mkdir(exist_ok=True)
log=open(meta/'backup.log','a',buffering=1);_backup_log=log
log.writelines(globals().pop('_early_notes',[]))
def inventory(label,args):
 r=run(args,check=False);(meta/(label+'.txt')).write_bytes(r.stdout+b'\nSTDERR:\n'+r.stderr)
 if r.returncode:note('Inventory warning '+label+' exit '+str(r.returncode))
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb') as f:
  for b in iter(lambda:f.read(4*1024*1024),b''):h.update(b)
 return h.hexdigest()
def registered_backup(record,downloads):
 name=record.get('filename','')
 if record.get('status')!='success' or not isinstance(name,str) or not re.fullmatch(r'vps-full-[0-9]{8}T[0-9]{6}Z\.tar',name):return None
 p=downloads/name
 if type(record.get('bytes')) is not int or record['bytes']<=0:return None
 if p.is_symlink() or not p.is_file() or p.stat().st_size!=record.get('bytes'):return None
 if sha(p)!=record.get('sha256'):return None
 return name

def preserve_pending_tars(records,downloads,result):
 # Mac checksum verification plus gate delete is the sole completed-tar deletion
 # authority. Keeping pending pulls eliminates the race with a concurrent gate
 # delete of a replacement tar, and never risks the only verified copy.
 records=pathlib.Path(records);downloads=pathlib.Path(downloads);verified=[]
 for sidecar in records.glob('vps-full-*.tar.json'):
  try:
   if sidecar.is_symlink() or not stat.S_ISREG(sidecar.lstat().st_mode):continue
   record=json.loads(sidecar.read_text())
   if not isinstance(record,dict):continue
   name=registered_backup(record,downloads)
   if name and sidecar.name==name+'.json':verified.append(name)
  except (OSError,ValueError,TypeError):continue
 result['retained']=sorted(set(verified),reverse=True);result['removed']=[]
 return []

def active(user=False,kind='service'):
 return [x.split()[0] for x in ctl(['list-units','--type='+kind,'--state=active','--no-legend','--no-pager'],user=user).stdout.decode().splitlines() if x.strip() and x.split()[0]!='vps-full-backup.service']
def request(url,auth=False,headers=None,method='GET'):
 hd=dict(headers or {})
 if auth:
  fields={}
  for line in pathlib.Path('/root/vps-browser/login.txt').read_text().splitlines():
   if ':' in line:
    k,v=line.split(':',1);fields[k.strip().lower()]=v.strip()
  hd['Authorization']='Basic '+base64.b64encode((fields['username']+':'+fields['password']).encode()).decode()
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers=hd,method=method),timeout=45) as r:return r.status,dict(r.headers),r.read(1024)
 except urllib.error.HTTPError as e:return e.code,dict(e.headers),e.read(1024)
def verify_download(final,url,requester=None):
 requester=requester or request
 size=final.stat().st_size
 status,_,_=requester(url)
 if status!=401:raise RuntimeError('Unauthenticated download not denied: '+str(status))
 status,headers,_=requester(url,True,method='HEAD')
 if status!=200 or headers.get('Content-Length')!=str(size):raise RuntimeError('Authenticated HEAD length mismatch')
 if not size:raise RuntimeError('Empty final archive')
 for start,end in [(0,min(511,size-1)),(max(0,size-512),size-1)]:
  status,headers,data=requester(url,True,{'Range':f'bytes={start}-{end}'})
  if status!=206 or headers.get('Content-Range')!=f'bytes {start}-{end}/{size}' or len(data)!=end-start+1:raise RuntimeError('Authenticated resumed download failed '+str(status))
  with final.open('rb') as f:
   f.seek(start)
   if data!=f.read(end-start+1):raise RuntimeError('HTTPS download bytes differ from final archive')

state={'stopped':[],'user_stopped':[],'frozen':[],'containers':[],
       'attempt':{'stamp':stamp,'name':name,'stage':stage.name,'root':str(BASE),
                  'workflow':'vps-full-backup'}}
save(STATE,state)  # Persist exact attempt identity BEFORE any work or quiescence.
try:
 note('Started independent root full-persistent-file backup')
 mounts=json.loads(run(['findmnt','-J','-l','-o','TARGET,SOURCE,FSTYPE,OPTIONS']).stdout)['filesystems'];save(meta/'mounts.json',mounts)
 # Classify only after Docker identity, mappings and storage configuration are known.
 for label,args in [('disk-layout',['lsblk','-O','-J']),('filesystem-uuids',['blkid']),('mount-configuration',['findmnt','--fstab','--evaluate']),('partitions-sda',['sfdisk','--dump','/dev/sda']),('packages',['dpkg-query','-W','-f=${binary:Package}\t${Version}\n']),('system-units',['systemctl','list-unit-files','--no-pager']),('system-services',['systemctl','list-units','--all','--no-pager']),('user-units',['systemctl','--user','list-unit-files','--no-pager']),('user-services',['systemctl','--user','list-units','--all','--no-pager']),('docker-info',['docker','info']),('docker-images',['docker','image','ls','--digests','--no-trunc']),('docker-version',['docker','version']),('application-processes',['ps','-eo','pid,ppid,user,comm,cgroup']),('npm-global',['npm','list','-g','--depth=0']),('os-version',['uname','-a']),('caddy-version',['caddy','version']),('codex-version',['codex','--version'])]:inventory(label,args)
 ids=run(['docker','ps','-aq','--no-trunc']).stdout.decode().split();running=run(['docker','ps','-q','--no-trunc']).stdout.decode().split();state['containers']=running;save(STATE,state)
 containers=json.loads(run(['docker','inspect']+ids).stdout) if ids else [];save(meta/'containers.json',containers)
 vols=run(['docker','volume','ls','-q']).stdout.decode().split();volumes=json.loads(run(['docker','volume','inspect']+vols).stdout) if vols else [];save(meta/'volumes.json',volumes)
 docker_info=json.loads(run(['docker','info','--format','{{json .}}']).stdout)
 containerd_root=running_containerd_root()
 save(meta/'docker-storage.json',{'info':docker_info,'containerd_root':containerd_root})
 mount_plan=classify_mounts(mounts,containers,volumes,docker_info,containerd_root,str(BASE));save(meta/'mount-classification.json',mount_plan)
 state['original']={'system':active(),'user':active(True),'timers':active(kind='timer'),'sockets':active(kind='socket'),'user_sockets':active(True,kind='socket'),'containers':running}
 save(STATE,state);save(meta/'original-running-state.json',state['original'])
 # Include all persistent directory trees; exclude only mounts, sockets, own output, and pre-existing backup archives.
 roots,exclusions,expected,occupied,free=measure_space(mount_plan)
 python_packages=[]
 for root,members in expected.items():
  for rel in members:
   if rel.endswith('.dist-info/METADATA'):
    p=pathlib.Path(root)/rel
    with p.open(errors='replace') as f:
     header=f.read(4096)
    n=re.search(r'^Name: (.+)$',header,re.M);v=re.search(r'^Version: (.+)$',header,re.M)
    if n and v:python_packages.append({'metadata':str(p),'name':n.group(1),'version':v.group(1)})
 save(meta/'python-package-versions.json',python_packages)
 for label,args in [('node-version',['node','--version']),('python-version',['python3','--version']),('openssl-version',['openssl','version']),('tar-version',['tar','--version']),('zstd-version',['zstd','--version'])]:inventory(label,args)
 space=space_report(occupied,free,BASE/'metadata')
 save(meta/'space-check.json',space)
 if not space['sufficient']:raise RuntimeError('Insufficient free space for backup peak; previous backups preserved')
 save(meta/'exclusions.json',exclusions);save(meta/'expected-members.json',expected)
 # Validate existing authentication without showing credential values.
 code,_,_=request('https://srv2051088.hstgr.cloud/browser/',True)
 if code not in (200,302):raise RuntimeError('Existing browser login failed validation: '+str(code))
 # Freeze the controlling service rather than killing the scheduled agent.
 # Stop other writers normally. Record intent before each action for crash recovery.
 for u in active(kind='timer'):
  state['stopped'].append(u);save(STATE,state)
  if u==globals().get('REPORTING_TIMER','hc-reporting-channel.timer'):
   start_reporting_pinger()
  ctl(['stop',u])
  if u==globals().get('REPORTING_TIMER','hc-reporting-channel.timer'):
   # A timer stop alone does not drain an already-running deep-health sender.
   # Stop it before services quiesce, then supersede any in-flight failure ping.
   ctl(['stop','hc-reporting-channel.service'])
   if not _run_ping():raise RuntimeError('Post-drain reporting ping failed')
 for u in ['hermes-gateway.service','dconf.service']:
  if u in active(True):
   state.setdefault('user_frozen',[]).append(u);save(STATE,state);ctl(['freeze',u],user=True)
 if running:run(['docker','stop','--time','60']+running)
 services=['cron.service','unattended-upgrades.service','vps-browser-novnc.service','vps-browser-taskbar.service','vps-browser-desktop.service','vps-browser-display.service','docker.service','docker.socket','containerd.service','caddy.service','rsyslog.service','chrony.service']
 planned=[u for u in services if ctl(['is-active','--quiet',u],check=False).returncode==0]
 state['stopped'].extend(planned);save(STATE,state)
 for u in planned:ctl(['stop',u])
 for u in ['hermes-webui.service','hermes-dashboard.service','systemd-journald.service']:
  state['frozen'].append(u);save(STATE,state);ctl(['freeze',u])
 controlled=[]
 for key,user in [('frozen',False),('user_frozen',True)]:
  for u in state.get(key,[]):
   group=ctl(['show',u,'--property=ControlGroup','--value'],user=user).stdout.decode().strip()
   if not group.startswith('/') or group=='/':raise RuntimeError('Unsafe controlled service cgroup: '+u)
   controlled.append(group)
 own_group=ctl(['show','vps-full-backup.service','--property=ControlGroup','--value'],check=False)
 group=own_group.stdout.decode().strip()
 if own_group.returncode==0 and group.startswith('/') and group!='/':controlled.append(group)
 state['controlled_cgroups']=controlled;save(STATE,state)
 pause_unmanaged_hermes(state,controlled);validate_quiescence(state,controlled)
 run(['sync']);note('Writers quiesced; Hermes services, unmanaged Hermes writers and journal paused')
 # Re-observe host mounts after Docker/containerd shutdown; stale overlay exclusions hide real directories.
 mounts=json.loads(run(['findmnt','-J','-l','-o','TARGET,SOURCE,FSTYPE,OPTIONS']).stdout)['filesystems'];save(meta/'mounts-quiesced.json',mounts)
 mount_plan=classify_mounts(mounts,containers,volumes,docker_info,containerd_root,str(BASE))
 if mount_plan['docker_overlays']:raise RuntimeError('Docker overlays remain mounted after quiescence')
 save(meta/'mount-classification-quiesced.json',mount_plan)
 mount_exclusions=mount_plan['exclusions'];exclusions['mounts']=mount_exclusions
 # Rescan after graceful shutdown; record paths that applications removed themselves.
 before=expected;expected,_=scan_manifest(roots,exclusions)
 disappeared={root:sorted(set(before[root])-set(expected[root])) for root in roots}
 save(meta/'application-shutdown-removed-paths.json',disappeared)
 save(meta/'application-shutdown-created-paths.json',{root:sorted(set(expected[root])-set(before[root])) for root in roots})
 save(meta/'exclusions.json',exclusions);save(meta/'expected-members.json',expected)
 # Native SQLite opens ONLY staged copies; live DB/WAL/SHM are read as ordinary files.
 validate_quiescence(state,controlled)
 dbdir=stage/'sqlite-native';dbdir.mkdir();dbreport=[];sqlite_warnings=[]
 for root,members in expected.items():
  for rel in members:
   p=pathlib.Path(root)/rel
   if not p.is_file() or p.is_symlink() or p.suffix not in ('.db','.sqlite','.sqlite3'):continue
   with p.open('rb') as f:signature=f.read(16)
   if signature!=b'SQLite format 3\x00':continue
   dest=dbdir/(hashlib.sha256(str(p).encode()).hexdigest()+'.sqlite')
   checks=sqlite_native_copy(p,dest,stage)
   if checks is None:
    # Helper connections are closed; this destination is scratch in this attempt only.
    dest.unlink(missing_ok=True)
    warning=str(p)+': header-only/invalid SQLite file; included as plain file'
    note('WARNING '+warning);sqlite_warnings.append(warning)
    dbreport.append({'source':str(p),'status':'plain-file','warning':warning})
    continue # Keep the original in expected and the filesystem tar, without a native claim.
   dbreport.append({'source':str(p),'backup':str(dest.relative_to(stage)),'integrity_check':checks})
   if checks!=['ok']:raise RuntimeError('SQLite integrity check failed: '+str(p))
 save(meta/'sqlite-native.json',dbreport)
 note('SQLite native backups verified: '+str(sum(r.get('integrity_check')==['ok'] for r in dbreport)))
 fsfiles=[];coverage={}
 for root in roots:
  validate_quiescence(state,controlled)
  tag={'/':'root','/boot':'boot','/boot/efi':'boot-efi'}[root];archive=stage/(tag+'.tar.zst');err=meta/(tag+'-tar-warnings.log')
  if root==roots[0]:validate_rebuildable_clones(exclusions)
  skip=filesystem_exclusions(root,exclusions)
  opts=['--exclude=./'+str(pathlib.Path(x).relative_to(root)) for x in skip]
  with open(err,'wb') as e:
   r=sp.run(['tar','--create','--file='+str(archive),'--use-compress-program=zstd -T2 -3','--format=pax','--numeric-owner','--acls','--xattrs','--xattrs-include=*','--sparse','--one-file-system','--atime-preserve=system','--no-wildcards','--anchored','-C',root]+opts+['.'],stdout=sp.DEVNULL,stderr=e,env=ENV)
  if r.returncode:raise RuntimeError('Filesystem archive failed: '+root+'; see '+err.name)
  if err.stat().st_size:raise RuntimeError('Unexpected filesystem archive warning: '+err.name)
  run(['zstd','--test',str(archive)])
  proc=sp.Popen(['zstd','-dc',str(archive)],stdout=sp.PIPE,stderr=sp.PIPE)
  members=set()
  with tarfile.open(fileobj=proc.stdout,mode='r|') as tf:
   for m in tf:members.add(m.name.removeprefix('./').rstrip('/') or '.')
  proc.stdout.close();error=proc.stderr.read();rc=proc.wait()
  if rc:raise RuntimeError('Archive read failed '+str(error))
  missing=set(expected[root])-members
  if missing:raise RuntimeError('Missing filesystem members: '+repr(sorted(missing)[:20]))
  if root==roots[0]:validate_rebuildable_clones(exclusions)
  coverage[root]={'verified_members':len(members),'missing':[],'compression_test':'passed','readability':'passed'};fsfiles.append(archive)
  note('Verified '+root+' archive members '+str(len(members)))
 save(meta/'coverage-verification.json',coverage)
 release_packaging_lock(packaging_lock,note)
 required=['etc/passwd','etc/shadow','etc/group','etc/gshadow']
 if not set(required)<=set(expected['/']):raise RuntimeError('Required Linux account credential files missing')
 credential_paths=[]
 for root,members in expected.items():
  for rel in members:
   parts=pathlib.Path(rel).parts
   if '.ssh' in parts or '.codex' in parts or rel.startswith('etc/ssh/') or rel in required or pathlib.Path(rel).name.startswith('.env') or 'keyring' in rel.lower() or pathlib.Path(rel).name in ['Cookies','Login Data','Local State'] or 'caddy/.local/share' in rel or 'caddy/certificates' in rel:
    credential_paths.append(str(pathlib.Path(root)/rel))
 save(meta/'credential-inclusion-verification.json',{'status':'verified through complete archive member coverage','contents_not_printed':True,'paths':credential_paths})
 prior_removed=pathlib.Path('/srv/vps-backups/staging-20261003T143157Z/documentation/missing-prequiesce-paths.json')
 if prior_removed.exists():shutil.copy2(prior_removed,meta/'earlier-attempt-shutdown-removed-paths.json')
 attempts=meta/'attempts';attempts.mkdir(exist_ok=True)
 for p in WF.glob('attempt-*-failure.json'):shutil.copy2(p,attempts/p.name)
 recovery=recover(defer_reporting=globals().get('_reporting_pinger') is not None);save(meta/'service-recovery.json',recovery)
 if recovery.get('recovery_errors'):raise RuntimeError('Service recovery failure: '+repr(recovery['recovery_errors']))
 orig=json.loads((meta/'original-running-state.json').read_text())
 if globals().get('_reporting_pinger') is not None:
  # Reporting is intentionally deferred through final packaging. Preserve the
  # persisted original state for final/timeout recovery; filter this view only.
  for key in ('system','timers'):
   orig[key]=[u for u in orig[key] if u not in reporting_units()]
 # Socket/D-Bus activation and natural idle exits can change services indirectly.
 # Restore these original services too, then check the observed state again.
 for u in sorted(set(orig['system'])-set(active())):ctl(['start',u])
 for u in sorted(set(orig['user'])-set(active(True))):ctl(['start',u],user=True)
 missing_system=set(orig['system'])-set(active());missing_user=set(orig['user'])-set(active(True));missing_timers=set(orig['timers'])-set(active(kind='timer'))
 now_running=run(['docker','ps','-q','--no-trunc']).stdout.decode().split()
 missing_containers=[c for c in running if not any(x.startswith(c) for x in now_running)]
 if missing_system or missing_user or missing_timers or missing_containers:raise RuntimeError('Original running state not restored: '+repr((missing_system,missing_user,missing_timers,missing_containers)))
 note('Original system/user services, timers, containers restored and checked')
 warnings=['Full persistent-file backup, not a sector-by-sector disk image; no restoration test performed.','The BIOS boot partition /dev/sda14 has no filesystem: partition layout recorded; reinstall bootloader during restoration.','Unmounted /dev/sr0 is provider virtual optical provisioning media, not a mounted persistent filesystem; not included.','RAM-only credentials, external secret managers, Hostinger account settings and computer-only private keys are outside this backup. Stored tokens may expire; browser decryption may require the original keyring.','Essential OS processes remained running. Application writers were stopped; controlling WebUI and journald were temporarily frozen and thawed. SQLite native copies were integrity-checked.','Excluded virtual and memory-backed mounts, runtime sockets, dedicated workflow output and prior backup archives; exact paths in exclusions.json.']
 warnings.append('Snapshot covers persistent files present after quiescing. Application shutdown removed '+str(sum(len(v) for v in disappeared.values()))+' pre-capture paths in this attempt; exact paths in application-shutdown-removed-paths.json.')
 if prior_removed.exists():warnings.append('Earlier rejected attempt triggered application shutdown housekeeping that removed 41 paths (Hermes scratch/lease/lock files and systemd private temporary directories). These pre-shutdown paths cannot be recovered; exact paths recorded in earlier-attempt-shutdown-removed-paths.json. This is not a complete snapshot of the filesystem as it existed before that attempt.')
 warnings.append('Initial inventory attempt failed because systemd did not inherit the interactive npm PATH; fixed without changing installed applications.')
 warnings.extend(sqlite_warnings)
 save(meta/'warnings.json',warnings)
 (meta/'RESTORE.md').write_text('''# Full persistent-file restore (root required)
This is not a disk image and was not tested by a full restoration. Do not extract over a running server.
1. Boot Linux rescue media, download the authenticated archive, and verify its external SHA-256 checksum. Extract this outer tar into a secure directory (contains private credentials).
2. Read partitions-sda.txt, disk-layout.txt, filesystem-uuids.txt, mounts.json, and the archived /etc/fstab. On the CORRECT empty target disk, recreate a compatible partition table, EFI and BIOS boot partitions and sufficiently large root/boot filesystems. Restoring a partition dump or formatting destroys the target disk: inspect device names first. Preserve the recorded UUIDs or update fstab and boot configuration. FAT has no native POSIX ACL support.
3. Mount root at /mnt/restore, boot at /mnt/restore/boot, EFI at /mnt/restore/boot/efi. Extract root.tar.zst, boot.tar.zst, boot-efi.tar.zst into their corresponding mount roots: `tar --extract --use-compress-program=zstd --file=ARCHIVE --directory=TARGET --numeric-owner --same-owner --same-permissions --acls --xattrs --xattrs-include='*' --sparse`. Use GNU tar as root. Hardlinks, symlinks, timestamps, sparse files, ACLs and xattrs are encoded in the archives. Review SELinux labels/capabilities where applicable.
4. Original SQLite files and their WALs are included. sqlite-native.json maps coherent optional native copies; entries with status plain-file are invalid SQLite inputs preserved only in the filesystem archives, without a native copy or integrity check. To use a native copy, with that application's writers stopped, replace the mapped DB, remove its obsolete WAL/SHM only after preserving originals, and restore original ownership/mode. Never mix a native DB copy with an old WAL.
5. Bind mount /dev, /proc, /sys, /run, chroot into restored root. Reinstall the matching GRUB bootloader for BIOS and/or UEFI on the correct target disk, regenerate initramfs and grub configuration. Provider firmware entries and BIOS boot sectors are not captured here.
6. Review /etc/netplan, systemd-networkd, DNS, hostname, fstab, SSH and firewall settings for the new host. Bring up networking carefully. Restore original services and container state from original-running-state.json, containers.json and volumes.json; Docker data and images are archived. Do not blindly start duplicate cron jobs on a second host.
7. Preserve complete SSH directories and /etc/ssh host keys, passwd/shadow/group/gshadow, TLS keys, app environments, OAuth credentials and OS keyrings. Treat all backup contents as highly sensitive. Tokens may expire, remote account settings are not captured, and browser credentials may depend on the original user's keyring/login context.
8. Backup download route is operational configuration added after capture; reconfigure an authenticated Caddy /backups route separately if restoring backup hosting. Never expose the archive publicly. No passwords/tokens are in the download URL.
'''+rebuildable_restore_text(exclusions))
 checks={str(p.relative_to(stage)):sha(p) for p in fsfiles+list(dbdir.iterdir())};save(meta/'payload-sha256.json',checks)
 note('All filesystem and database verification completed; packaging final archive')
 log.close()
 partial=downloads/(name+'.partial');run(['tar','--create','--format=pax','--file='+str(partial),'-C',str(stage),'.'])
 # Read every outer member's payload and validate embedded payload hashes.
 seen=set()
 with tarfile.open(partial,'r:') as tf:
  for m in tf:
   if m.isfile():
    f=tf.extractfile(m);h=hashlib.sha256()
    for b in iter(lambda:f.read(4*1024*1024),b''):h.update(b)
    key=m.name.removeprefix('./');seen.add(key)
    if key in checks and h.hexdigest()!=checks[key]:raise RuntimeError('Outer payload checksum mismatch: '+key)
 if not set(checks)<=seen:raise RuntimeError('Final archive missing required payloads')
 digest=sha(partial);final=downloads/name;partial.chmod(0o640);shutil.chown(partial,group='caddy');os.replace(partial,final)
 # Download exposure only whitelisted workflow archive names, using the EXISTING browser auth hash.
 config=pathlib.Path('/etc/caddy/Caddyfile');old=config.read_text();backup=meta/'Caddyfile.before-publication';backup.write_text(old)
 if '# VPS FULL BACKUP DOWNLOADS' not in old:
  auth=re.search(r'basicauth\s*\{([^}]+)\}',old).group(1)
  block='''    # VPS FULL BACKUP DOWNLOADS
    handle_path /backups/* {
        route {
            basicauth {AUTH
            }
            @backup path_regexp backup ^/vps-full-[0-9]{8}T[0-9]{6}Z\\.tar$
            handle @backup {
                root * /srv/vps-backups/downloads
                file_server
            }
            respond 404
        }
    }
'''.replace('AUTH',auth)
  new=old.replace('srv2051088.hstgr.cloud, hermes.gameofcreation.tech {','srv2051088.hstgr.cloud, hermes.gameofcreation.tech {\n'+block,1)
  candidate=WF/'Caddyfile.candidate';candidate.write_text(new);run(['caddy','validate','--config',str(candidate),'--adapter','caddyfile'])
  config.write_text(new)
  try:ctl(['reload','caddy.service'])
  except Exception:config.write_text(old);ctl(['reload','caddy.service']);raise
 url='https://srv2051088.hstgr.cloud/backups/'+name
 verify_download(final,url)
 if sha(final)!=digest:raise RuntimeError('Final archive changed after atomic publication')
 for path in ['../etc/shadow','not-a-backup.tar',name+'.partial']:
  code,_,_=request('https://srv2051088.hstgr.cloud/backups/'+path,True)
  if path!='../etc/shadow' and code!=404:raise RuntimeError('Unexpected download exposure: '+path)
 result={'status':'success','filename':name,'bytes':final.stat().st_size,'sha256':digest,'url':url,'backup_directory':str(downloads),'coverage':coverage,'sqlite_native_count':sum(r.get('integrity_check')==['ok'] for r in dbreport),'services_restored':True,'warnings':warnings,'removed':[]}
 # Only registered completed backups produced by this workflow are eligible for retention.
 records=BASE/'metadata';records.mkdir(exist_ok=True)
 save(records/(name+'.json'),result);(records/(name+'.sha256')).write_text(digest+'  '+name+'\n')
 # Corrupt/invalid sidecars are skipped by the helper and their metadata is
 # never deleted: keeping historical metadata is a hard limit.
 preserve_pending_tars(records,downloads,result)
 save(records/(name+'.json'),result)
 logdest=records/(name+'.logs');shutil.copytree(meta,logdest)
 # Guarded success cleanup of THIS attempt only, under packaging exclusion.
 held=globals().get('packaging_lock')
 cleanup_lock=held if held is not None and not held.closed else acquire_packaging_lock(note)
 try:cleanup_attempt_stage(BASE,WF,state['attempt'],log_cleanup_action,retain=False)
 finally:
  if cleanup_lock is not held:release_packaging_lock(cleanup_lock,note)
 save(WF/'latest-result.json',result)
except BaseException as e:
 # A failed publication must never leave an apparently completed downloadable archive.
 if 'final' in globals() and final.exists() and not (BASE/'metadata'/(name+'.json')).exists():
  os.replace(final, pathlib.Path(str(final)+'.failed'))
 try:
  rec=recover(defer_reporting=globals().get('_reporting_pinger') is not None);save(meta/'service-recovery.json',rec)
 except BaseException as rexc:rec={'recovery_errors':[str(rexc)]}
 error={'status':'failed','error':str(e),'stage':str(stage),'recovery':rec,'traceback':traceback.format_exc(),'previous_backups_preserved':True}
 save(WF/'latest-result.json',error)
 try:note('FAILED '+str(e))
 except Exception:pass
 # Remove only our own stage after this process has ceased writing to it.
 try:
  active_log=globals().get('_backup_log')
  if active_log is not None and not active_log.closed:active_log.flush();active_log.close()
 except Exception:pass
 try:
  held=globals().get('packaging_lock')
  cleanup_lock=held if held is not None and not held.closed else acquire_packaging_lock(note)
  try:cleanup_attempt_stage(BASE,WF,state['attempt'],log_cleanup_action,retain=True)
  finally:
   if cleanup_lock is not held:release_packaging_lock(cleanup_lock,note)
 except BaseException as cleanup_exc:
  try:note('WARNING staging cleanup failed: '+str(cleanup_exc))
  except Exception:pass
 sys.exit(1)

finally:
 try:
  if globals().get('_reporting_pinger') is not None:
   recovery=recover()
   if recovery.get('recovery_errors'):raise RuntimeError('Final reporting recovery failed')
 finally:
  try:stop_reporting_pinger()
  finally:release_packaging_lock(packaging_lock,note)

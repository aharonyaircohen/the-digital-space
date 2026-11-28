export const retentionDays = 30
const dayMs = 86_400_000

export function backupObjects<T extends {Key?: string; LastModified?: Date}>(objects: T[], prefix: string) {
  return objects.filter(object => {
    if (!object.Key?.startsWith(prefix)) return false
    const filename = object.Key.slice(prefix.length)
    return /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f\d-]{36}\.dump$/.test(filename) &&
      Number.isFinite(object.LastModified?.getTime())
  })
}

export function expiredBackups(objects: {Key?: string; LastModified?: Date}[], prefix: string, newest: string, now = Date.now(), keep = 7) {
  const ordered = backupObjects(objects, prefix)
    .sort((a,b) => b.LastModified!.getTime() - a.LastModified!.getTime() || b.Key!.localeCompare(a.Key!))
  return ordered.slice(keep)
    .filter(item => item.Key !== newest && item.LastModified!.getTime() < now - retentionDays * dayMs)
    .map(item => item.Key!)
}

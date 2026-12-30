export function scheduleDateCopy(original:string, startsAt:string|null|undefined, timeZone='Asia/Jerusalem') {
 if(!startsAt || !Number.isFinite(Date.parse(startsAt)))return original
 const date=new Date(startsAt)
 try {
  const day=new Intl.DateTimeFormat('he-IL',{weekday:'long',timeZone}).format(date)
  const numeric=new Intl.DateTimeFormat('he-IL',{day:'numeric',month:'numeric',timeZone}).format(date).replace(/\.$/,'')
  const time=new Intl.DateTimeFormat('he-IL',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone}).format(date)
  return original.replace(/יום [^ ]+ \d{1,2}\.\d{1,2} בשעה \d{1,2}:\d{2}/,`${day} ${numeric} בשעה ${time}`)
 }catch{return original}
}

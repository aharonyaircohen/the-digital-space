import {parseGrowBody} from '../grow/notification.ts'

/** Validate JSON structure before JSON.parse can erase duplicate (including escaped) keys. */
export function strictGrowMakeJson(text: string): unknown {
 let i=0
 const ws=()=>{while (/\s/.test(text[i]??'') && i<text.length)i++}
 const string=()=>{const start=i++;for(;i<text.length;i++){if(text[i]==='\\'){i++;continue}if(text[i]==='"'){i++;return JSON.parse(text.slice(start,i)) as string}}throw Error('json')}
 const value=(depth:number):void=>{
  if(depth>16)throw Error('depth');ws()
  if(text[i]==='{'){
   i++;ws();const keys=new Set<string>();if(text[i]==='}'){i++;return}
   for(;;){ws();if(text[i]!=='"')throw Error('key');const key=string();if(keys.has(key)||['__proto__','constructor','prototype'].includes(key))throw Error('duplicate');keys.add(key);ws();if(text[i++]!==':')throw Error('colon');value(depth+1);ws();const end=text[i++];if(end==='}')return;if(end!==',')throw Error('comma')}
  }
  if(text[i]==='['){i++;ws();if(text[i]===']'){i++;return}for(;;){value(depth+1);ws();const end=text[i++];if(end===']')return;if(end!==',')throw Error('comma')}}
  if(text[i]==='"'){string();return}
  const match=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));if(!match)throw Error('value');i+=match[0].length
 }
 value(0);ws();if(i!==text.length)throw Error('trailing');return JSON.parse(text)
}
export async function parseGrowMakeBody(body:Uint8Array,contentType:string) {
 if(body.byteLength>65536)return null
 try {
  const type=contentType.split(';')[0].trim().toLowerCase()
  const text=new TextDecoder('utf-8',{fatal:true}).decode(body)
  if(type==='application/json')return strictGrowMakeJson(text)
  if(type!=='application/x-www-form-urlencoded'||/%(?![a-f0-9]{2})/i.test(text))return null
  return parseGrowBody(body,contentType)
 }catch{return null}
}

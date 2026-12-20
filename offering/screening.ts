import {createHmac,timingSafeEqual} from 'node:crypto'
import type {Pool} from '../database/transaction.ts'
export const screeningCookie=(slug:string)=>'offering-screening-'+slug
export function signScreeningPass(slug:string,revision:string,id:number,secret:string,now=Date.now()) {
 const payload=Buffer.from(JSON.stringify({slug,revision,id,at:now})).toString('base64url')
 return payload+'.'+createHmac('sha256',secret).update(payload).digest('hex')
}
export function readScreeningPass(value:string|undefined,slug:string,revision:string,secret:string,now=Date.now()):number|null {
 if(!value||value.length>1024||secret.length<32)return null
 const [payload,mac,...rest]=value.split('.')
 if(!payload||!/^[a-f0-9]{64}$/.test(mac??'')||rest.length)return null
 if(!timingSafeEqual(createHmac('sha256',secret).update(payload).digest(),Buffer.from(mac,'hex')))return null
 try {const p=JSON.parse(Buffer.from(payload,'base64url').toString());return p.slug===slug&&p.revision===revision&&Number.isSafeInteger(p.id)&&p.id>0&&Number.isSafeInteger(p.at)&&now>=p.at&&now-p.at<30*60*1000?p.id:null} catch{return null}
}
export async function freshScreeningPass(db:Pick<Pool,'query'>,value:string|undefined,slug:string,courseId:number,revision:string,secret:string) {
 const id=readScreeningPass(value,slug,revision,secret);if(!id)return null
 const {rows:[row]}=await db.query("SELECT id FROM course_screenings WHERE id=$1 AND course_id=$2 AND slug=$3 AND wording_version=$4 AND outcome='passed' FOR SHARE",[id,courseId,slug,revision])
 return row?id:null
}

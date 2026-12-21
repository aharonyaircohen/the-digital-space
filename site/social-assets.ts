import {sql,type PostgresAdapter} from '@payloadcms/db-postgres'
import type {PayloadRequest} from 'payload'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type {SiteArticleMedia} from '../payload-types'
import type {Payload as PayloadAPI} from 'payload'
import {GetObjectCommand,S3Client} from '@aws-sdk/client-s3'
import {legacyArticleBytes,safeFilename} from '../storage/article-bytes.ts'
import {r2ClientConfig} from '../storage/s3.ts'
import {readMediaStorage} from '../staging/environment.ts'
import {safePublicImage} from './social-image.ts'
import {siteOrigin} from './seo.ts'

// Storage is selected from established server configuration, never a CMS URL.
async function storedImageBytes(payload: Pick<PayloadAPI,'db'>, media: SiteArticleMedia,request?:PayloadRequest): Promise<Buffer> {
  const storage=readMediaStorage()
  if (!media.filename || !safeFilename(media.filename)) throw Error('Invalid public image filename')
  if(storage.kind === 'r2') {
    const client=new S3Client(r2ClientConfig(storage))
    try {
      const object=await client.send(new GetObjectCommand({Bucket:storage.bucket,Key:'articles/'+media.filename}),{abortSignal:AbortSignal.timeout(10000)})
      if(!object.Body || (object.ContentLength ?? 0)>8*1024*1024)throw Error('Public image unavailable')
      const chunks:Buffer[]=[];let size=0
      for await(const chunk of object.Body as AsyncIterable<Uint8Array>) {const bytes=Buffer.from(chunk);size+=bytes.length;if(size>8*1024*1024)throw Error('Public image too large');chunks.push(bytes)}
      return Buffer.concat(chunks)
    } finally {client.destroy()}
  }
  const transactionID=await request?.transactionID
  const session=transactionID?(payload.db as unknown as PostgresAdapter).sessions?.[transactionID]:undefined
  if(transactionID&&!session)throw Error('Public image validation transaction unavailable')
  const {rows}=session?await session.db.execute(sql`SELECT bytes FROM article_media_bytes WHERE filename=${media.filename}`)
    :await payload.db.pool.query('SELECT bytes FROM article_media_bytes WHERE filename=$1',[media.filename])
  const bytes=rows[0]?.bytes ?? await legacyArticleBytes(storage.directory,media as unknown as Record<string,unknown>,media.filename)
  if(!bytes)throw Error('Public image bytes unavailable')
  return Buffer.from(bytes)
}
type AssetPayload = Pick<PayloadAPI,'find'|'db'>
export type AssetReaders = {publicRoot?:string; request?:PayloadRequest; mediaBytes?:(media:SiteArticleMedia)=>Promise<Buffer>}
async function decoded(bytes:Buffer) {
  if(!bytes.length || bytes.length>8*1024*1024)throw Error('Invalid public image bytes')
  const image=sharp(bytes,{limitInputPixels:40_000_000}),info=await image.metadata()
  if(!info.width || !info.height)throw Error('Invalid public image dimensions')
  await image.raw().toBuffer()
}
export async function publishedImageReference(reference:string,payload:AssetPayload,readers:AssetReaders={}) {
  if(!safePublicImage(reference,siteOrigin()))throw Error('Invalid configured public social image')
  const url=new URL(reference,siteOrigin())
  // Existing HTTPS editorial CDN allowlist is checked by syntax here. Availability
  // is checked by bounded CI/staging GETs; never probe arbitrary editor URLs.
  if(url.origin!==siteOrigin())return reference
  const mediaPrefix=/^\/(?:admin\/)?api\/site-article-media\/file\//
  if(mediaPrefix.test(url.pathname)) {
    const filename=decodeURIComponent(url.pathname.replace(mediaPrefix,''))
    const result=await payload.find({collection:'site-article-media',overrideAccess:false,draft:false,depth:0,limit:1,where:{filename:{equals:filename}}})
    const media=result.docs[0]
    if(!media || !media.mimeType?.startsWith('image/'))throw Error('Public social image is unavailable or not an image')
    await decoded(await (readers.mediaBytes ? readers.mediaBytes(media) : storedImageBytes(payload,media,readers.request)))
  } else {
    try {await decoded(await readFile(path.join(readers.publicRoot ?? path.join(process.cwd(),'public'),url.pathname)))}
    catch {throw Error('Configured public image bytes unavailable or invalid')}
  }
  return reference
}
export async function publishedArticleHero(hero:unknown,payload:AssetPayload,readers:AssetReaders={}) {
  const id=typeof hero==='object'&&hero!==null&&'id' in hero?hero.id:hero
  if(hero===null || hero===undefined)return undefined
  if((typeof id!=='number' && typeof id!=='string') || !id)throw Error('Invalid public article hero identity')
  const result=await payload.find({collection:'site-article-media',overrideAccess:false,draft:false,depth:0,limit:1,where:{id:{equals:id}}})
  const media=result.docs[0]
  if(!media?.url || !media.mimeType?.startsWith('image/'))throw Error('Public article hero is unavailable or not an image')
  // The URL must point back to this exact public media owner, never a request
  // credential, an unpublished upload, or an arbitrary protected collection.
  await publishedImageReference(media.url,payload,readers)
  return media.url
}

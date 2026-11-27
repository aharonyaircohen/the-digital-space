import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {createLocalReq, getPayload} from 'payload'
import {sql} from '@payloadcms/db-postgres'
import {down,up} from '../migrations/20261127_202207_add_course_space_brand_preset.ts'

const url = new URL(process.env.DATABASE_URL || 'invalid:')
assert.equal(process.env.NODE_ENV,'production')
assert.equal(process.env.PAYLOAD_LOCAL_BENCHMARK,'1')
assert(!process.env.RENDER && !process.env.PAYLOAD_RENDER_STAGING)
assert.equal(url.protocol,'postgres:')
assert.equal(url.hostname,'127.0.0.1')
assert.match(url.pathname,/^\/course_space_qa_[a-f0-9]{16}$/)
const {default:config} = await import('../payload.config')
const payload=await getPayload({config,disableOnInit:true})
const pool=payload.db.pool
try {
  const identity = await pool.query('SELECT current_database() AS db,host(inet_server_addr()) AS host')
  assert.deepEqual(identity.rows[0],{db:url.pathname.slice(1),host:'127.0.0.1'})
  const ledger = await pool.query('SELECT name, batch FROM public.payload_migrations')
  assert(ledger.rows.some(r=>r.name==='20261127_202207_add_course_space_brand_preset'))
  assert(ledger.rows.length===6 && ledger.rows.every(r=>Number(r.batch)>0))
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM public.courses')).rows[0].n,0)
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM public.users')).rows[0].n,0)
  const req = await createLocalReq({},payload)
  await payload.db.drizzle.transaction(async db=>{
    await db.execute(sql`INSERT INTO public.courses (id,title,space_brand_preset)
      VALUES (901001,'Migration sentinel','deep-green-ripple')`)
    await down({db,payload,req})
    const dropped=await db.execute(sql`SELECT to_regtype('public.enum_courses_space_brand_preset') AS preset_type,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
        AND table_name='courses' AND column_name='space_brand_preset') AS has_column,
      (SELECT title FROM public.courses WHERE id=901001) AS title`)
    assert.deepEqual(dropped.rows[0],{preset_type:null,has_column:false,title:'Migration sentinel'})
    await up({db,payload,req})
    const restored=await db.execute(sql`SELECT title,space_brand_preset FROM public.courses WHERE id=901001`)
    assert.deepEqual(restored.rows[0],{title:'Migration sentinel',space_brand_preset:null})
    await db.execute(sql`DELETE FROM public.courses WHERE id=901001`)
  })
  console.log('COURSE_SPACE_MIGRATION down_up_pass ephemeral=true')
  async function user(label:string,role:'admin'|'learner') {
    const email=`course-space-${label}@example.invalid`,password=randomBytes(24).toString('hex')
    const account=await payload.create({collection:'users',data:{email,password,role},overrideAccess:true})
    assert.equal(account.role,role)
    return {id:account.id,email,password}
  }
  const admin=await user('admin','admin')
  const a=await user('a','learner')
  const b=await user('b','learner')
  async function course(label:'A'|'B', count:number, userId:number) {
    const course=await payload.create({collection:'courses',overrideAccess:true,data:{
      title:'Synthetic Course '+label,format:'document',state:'draft',
      ...(label==='B'?{spaceBrandPreset:'indigo-lines' as const}:{}),
    }})
    assert.equal(course.spaceBrandPreset ?? null,label==='B'?'indigo-lines':null)
    const lessonIds=[]
    for(let i=1;i<=count;i++){
      const lesson=await payload.create({collection:'lessons',overrideAccess:true,data:{
        title:'Synthetic Lesson '+label+i,course:course.id,position:i*10,
        body:{root:{children:[{type:'paragraph',version:1,children:[
          {type:'text',text:'Synthetic lesson body',detail:0,format:0,mode:'normal',style:'',version:1},
        ],direction:null,format:'',indent:0}],direction:null,format:'',indent:0,type:'root',version:1}},
      }})
      lessonIds.push(lesson.id)
    }
    await payload.update({collection:'courses',id:course.id,data:{state:'published'},overrideAccess:true})
    await payload.create({collection:'enrollments',data:{course:course.id,user:userId},overrideAccess:true})
    return {courseId:course.id,lessonIds}
  }
  const fixture={admin:{email:admin.email,password:admin.password},
    a:{email:a.email,password:a.password,...await course('A',2,a.id)},
    b:{email:b.email,password:b.password,...await course('B',1,b.id)}}
  await writeFile(process.env.COURSE_SPACE_FIXTURE_FILE!,JSON.stringify(fixture),{mode:0o600,flag:'wx'})
  console.log('COURSE_SPACE_SEED pass synthetic_roles=3 courses=2 lessons=3')
} finally {
  await payload.destroy()
  await pool.end().catch(()=>{})
}

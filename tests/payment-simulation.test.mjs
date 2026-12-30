import test from 'node:test'
import assert from 'node:assert/strict'
import {paymentSimulationEnabled} from '../simulation/config.ts'
import {simulationOffering} from '../simulation/policy.ts'
import {readGrowConfig} from '../grow/config.ts'
import {deliverGrow} from '../grow/approve.ts'
import {checkoutProviderUrl} from '../offering/provider.ts'
import {paymentScheduleClosed} from '../offering/domain.ts'
import {simulationForm} from '../simulation/http.ts'
const staging={APP_ENV:'staging',PAYMENT_SIMULATION_ENABLED:'true',EMAIL_SENDING_ENABLED:'false',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3itaq9lscs73b26tl0',RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com'}
const local={APP_ENV:'local',NODE_ENV:'test',PAYMENT_SIMULATION_ENABLED:'true',EMAIL_SENDING_ENABLED:'false'}
test('simulation capability fails closed, including production with opt-in',()=>{
 for(const env of [staging,local])assert.equal(paymentSimulationEnabled(env),true)
 for(const patch of [{APP_ENV:'production'},{APP_ENV:undefined},{APP_ENV:'unknown'},{PAYMENT_SIMULATION_ENABLED:'false'},{PAYMENT_SIMULATION_ENABLED:undefined},{EMAIL_SENDING_ENABLED:'true'},{RENDER_SERVICE_ID:'other'},{RENDER_EXTERNAL_HOSTNAME:'other.onrender.com'}])assert.equal(paymentSimulationEnabled({...staging,...patch}),false,JSON.stringify(patch))
 for(const patch of [{RENDER:'true'},{PAYLOAD_RENDER_STAGING:'1'},{RENDER_SERVICE_ID:'hosted'},{NODE_ENV:'production'},{APP_ENV:undefined}])assert.equal(paymentSimulationEnabled({...local,...patch}),false)
 assert.equal(paymentSimulationEnabled({...local,NODE_ENV:'production',PAYLOAD_LOCAL_BENCHMARK:'1'}),true)
})
test('active simulation centrally blocks Grow config, cached transport, and real redirects',async()=>{
 const previous={...process.env}
 try{
 Object.assign(process.env,local)
 const config=readGrowConfig({...local,GROW_ENABLED:'true',GROW_PAGE_CODE:'present',GROW_USER_ID:'present'})
 assert.deepEqual(config,{enabled:false,approval:undefined})
 let calls=0
 const result=await deliverGrow({base:'https://secure.meshulam.co.il/api/light/server/1.0',pageCode:'present',userId:'present'},{},async()=>{calls++;throw Error('Grow request forbidden')})
 assert.equal(calls,0);assert.equal(result.code,'grow_simulation_disabled')
 assert.equal(checkoutProviderUrl('https://pay.grow.link/real','abc',true),'/payment-simulation/abc')
 assert.equal(checkoutProviderUrl('https://pay.grow.link/real','abc'),null)
 process.env.APP_ENV='production';assert.throws(()=>checkoutProviderUrl('https://pay.grow.link/real','abc',true),/disabled/)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
test('date exception is ephemeral, exact Masa only, never ordinary resolver data',()=>{
 const previous={...process.env};try{Object.assign(process.env,local)
 const course={id:1,slug:'masa-banishima',schedule:{paymentRequiresDates:true,datesAnnounced:false}}
 assert.equal(paymentScheduleClosed(course),true)
 assert.equal(paymentScheduleClosed(simulationOffering(course,{learnerId:1})),false)
 assert.equal(paymentScheduleClosed(simulationOffering(course)),true)
 assert.throws(()=>simulationOffering({...course,slug:'other'},{learnerId:1}),/unavailable/)
 process.env.APP_ENV='production';assert.throws(()=>simulationOffering(course,{learnerId:1}),/disabled/)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
test('direct HTTP mutation is blocked before DB use in production and with flag off',async()=>{
 const previous={...process.env};try{Object.assign(process.env,local)
 for(const patch of [{APP_ENV:'production'},{APP_ENV:'unknown'},{APP_ENV:''},{PAYMENT_SIMULATION_ENABLED:'false'}]){
  Object.assign(process.env,local,patch)
  await assert.rejects(()=>simulationForm(new Request('http://127.0.0.1/submit',{method:'POST'}),'simulation-start'),/disabled/)
 }
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})

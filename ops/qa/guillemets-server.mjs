// Isolated production-build harness: real configuration, only distDir overridden.
import next from 'next'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import config from '../../next.config.mjs'
if (process.env.GUILLEMETS_LOCAL_SERVER !== 'owned-loopback' || process.env.EMAIL_SENDING_ENABLED !== 'false') throw Error('Owned fixture only')
const builtConfig = JSON.parse(readFileSync('.next-proof-t102/required-server-files.json','utf8')).config
process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify({...builtConfig,distDir:'.next-proof-t102'})
const app = next({dev:false,dir:process.cwd(),conf:{...config,distDir:'.next-proof-t102'}})
await app.prepare()
createServer(app.getRequestHandler()).listen(8992,'127.0.0.1',()=>console.log('Owned guillemets app ready'))

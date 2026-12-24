'use strict'
const path=require('node:path')
const root=process.env.LESSON_LINK_REPO||path.resolve(__dirname,'../..')
const port=Number(process.env.LESSON_LINK_PORT||3424)
module.exports={
  testDir:__dirname,testMatch:'lesson-resources.pw.cjs',workers:1,fullyParallel:false,timeout:45000,
  outputDir:process.env.LESSON_LINK_RESULTS||'/tmp/lesson-link-results',
  reporter:'list',
  use:{baseURL:`http://127.0.0.1:${port}`,headless:true,launchOptions:require('./browser-launch.cjs').chromiumLaunchOptions()},
  webServer:{command:`node ${JSON.stringify(path.join(root,'ops/qa/lesson-resources-server.cjs'))}`,url:`http://127.0.0.1:${port}/learn/4/20`,reuseExistingServer:false,timeout:30000,env:{LESSON_LINK_REPO:root,LESSON_LINK_PORT:String(port)}},
}

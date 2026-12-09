'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
// Render actual artwork consumers offline. SSR runs no player effects or progress writes.
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { build } = require('esbuild')
const [repo, baseline, output, specPath] = process.argv.slice(2)
if (![repo, baseline, output].every(Boolean)) throw new Error('Expected repo, baseline source directory, output directory')
const defaultFiles = ['app/(learner)/_components/course-art.ts', 'app/(learner)/_components/public-course-preview.tsx',
  'app/(learner)/learn/preview/_components/synthetic-course-art.tsx', 'app/(learner)/_components/youtube-player.tsx']
const defaultEntry = `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
import Box from '@mui/material/Box';
import {courseArt} from './app/(learner)/_components/course-art';
import {PublicHome} from './app/(learner)/_components/public-course-preview';
import {StoryboardCourseArt} from './app/(learner)/learn/preview/_components/synthetic-course-art';
import {YouTubePlayer} from './app/(learner)/_components/youtube-player';
const course={title:'דוגמה',heading:'דוגמה',summary:'טקסט לדוגמה',description:'דוגמה',highlights:[],overviewHref:'#sample',signInHref:'#sample'};
module.exports=renderToStaticMarkup(<><PublicHome course={course}/><StoryboardCourseArt/><StoryboardCourseArt compact/>
<Box data-fixture="ripple" sx={{...courseArt,height:180}}/><Box sx={{position:'relative',height:180}}>
<YouTubePlayer courseId={0} lessonId={0} videoId="synthetic" title="דוגמה" startSeconds={0} captureClock={{}} onEnded={()=>{}} onPosition={()=>{}}/>
</Box></>);`
const { files = defaultFiles, entry = defaultEntry, mocks = {} } = specPath ? require(path.resolve(specPath)) : {}
fs.mkdirSync(output, { recursive: true })
async function main() {
  for (const state of ['base', 'migrated']) {
    // Substitute only inventoried files, resolving their shared imports in the work clone.
    const result = await build({ stdin: { contents: entry, resolveDir: repo, loader: 'tsx' }, bundle: true,
      platform: 'node', format: 'cjs', external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'next/link'], jsx: 'automatic', write: false,
      plugins: [{ name: 'baseline-artwork', setup(builder) {
        builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'fixture-mock' } : undefined)
        builder.onLoad({ filter: /.*/, namespace: 'fixture-mock' }, args => ({ contents: mocks[args.path], loader: 'tsx' }))
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'navigation', namespace: 'offline' }))
        builder.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({ contents: `export const useRouter=()=>({}); export const useSearchParams=()=>new URLSearchParams();` }))
        builder.onLoad({ filter: /\.[jt]sx?$/ }, args => {
          const relative = path.relative(repo, args.path)
          if (state !== 'base' || !files.includes(relative)) return undefined
          return { contents: fs.readFileSync(path.join(baseline, relative), 'utf8'),
            loader: relative.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: path.dirname(args.path) }
        })
      } }] })
    const mod = new Module(path.join(repo, 'ops/qa/chi9-art-generated.cjs'))
    mod.filename = path.join(repo, 'ops/qa/chi9-art-generated.cjs')
    mod.paths = Module._nodeModulePaths(repo)
    mod._compile(result.outputFiles[0].text, mod.filename)
    sanitizer.writeTextFile(path.join(output, `${state}-fixture.html`), mod.exports)
  }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })

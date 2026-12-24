'use client'
import {createRoot} from 'react-dom/client'
import {LearnerTheme} from '../app/(learner)/_components/learner-theme'
import {SiteHeader} from '../app/(learner)/_components/site-header'
import {LessonBody} from '../app/(learner)/_components/lesson-body'
import {LessonNavigation} from '../app/(learner)/_components/lesson-navigation'
import type {Lesson} from '../payload-types'

// Synthetic learner shell, exact source-generated Lesson 20 body; no CMS/user writes.
const fixture = (window as unknown as {__LESSON20__: {body: Lesson['body']; title: string; previousTitle: string}}).__LESSON20__
const text = (value: string) => ({type:'text',version:1,text:value,format:0})
const link = (url: string, label: string, type='link') => ({type,version:1,children:[text(label)],fields:{url,linkType:'custom',newTab:true}})
const first = new URLSearchParams(location.search).has('first')
const policy = new URLSearchParams(location.search).has('policy')
const policyBody = {root:{type:'root',version:1,direction:'rtl',format:'',indent:0,children:[
  {type:'paragraph',version:1,children:[link('/learn/4/20#internal','Internal destination')]},
  {type:'paragraph',version:1,children:[text('Inline '),link('https://resource.example.invalid/observed','External observation','autolink')]},
  ...['javascript:alert(1)','data:text/html,test','http://outside.invalid','//outside.invalid'].map((url,index)=>({type:'paragraph',version:1,children:[link(url,`Blocked ${index}`)]})),
]}} as Lesson['body']
createRoot(document.getElementById('root')!).render(<LearnerTheme>
  <SiteHeader signedIn courses={[]} />
  <main style={{maxWidth:900,padding:'24px 16px',margin:'auto'}}>
    <h1>{fixture.title}</h1>
    <LessonBody body={policy ? policyBody : fixture.body} title={fixture.title} framed />
    <LessonNavigation courseId={4} currentId={first ? 19 : 20} lessons={[{id:19,title:fixture.previousTitle,videoId:'abcdefghijk'},{id:20,title:fixture.title}]} />
  </main>
</LearnerTheme>)

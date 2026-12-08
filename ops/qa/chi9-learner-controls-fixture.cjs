// Actual components, synthetic data only. Static SSR executes no effects or progress writes.
'use strict'
exports.files = ['app/(learner)/_components/video-course.tsx', 'app/(learner)/_components/course-survey.tsx',
  'app/(learner)/_components/lesson-card.tsx', 'app/(learner)/_components/continue-lesson.tsx',
  'app/(learner)/learn/preview/_components/synthetic-lesson-nav.tsx']
exports.entry = `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
import Box from '@mui/material/Box';
import {VideoCourse} from './app/(learner)/_components/video-course';
import {CourseSurvey} from './app/(learner)/_components/course-survey';
import {LessonNumber} from './app/(learner)/_components/lesson-card';
import {ContinueCard} from './app/(learner)/_components/continue-lesson';
import {StoryboardLessonNav} from './app/(learner)/learn/preview/_components/synthetic-lesson-nav';
const lessons=[{id:1,title:'דוגמה',videoId:'sample00001'},{id:2,title:'דוגמה שנייה',videoId:'sample00002'}];
const progress={completed:0,total:2,percent:0,complete:false,completedLessonIds:[],resumeLessonId:null};
function Controls(){return <><LessonNumber index={1}/>
<ContinueCard target={{lesson:lessons[0],positionSeconds:12,timeLabel:'0:12'}} onOpen={()=>{}} reduceMotion/>
<CourseSurvey courseId={0} stage="before" questions={[{kind:'scale',label:'דוגמה',low:'מעט',high:'הרבה'}]} version="synthetic" preview/>
<VideoCourse courseId={0} learnerId={0} lessons={lessons} initialLessonId={1} progress={progress} playbackSeconds={{}} playback={[]}/>
<StoryboardLessonNav/></>}
// Exercise inherited focus, absent tds values (CSS initial), and explicit local paper overrides.
const variants=[{}, {'--tds-focus-ring':'initial', '--focus-on-paper':'initial'}, {
'--tds-focus-ring':'var(--focus-on-paper)', '--tds-lesson-badge':'var(--paper-2)',
'--tds-lesson-selected':'var(--paper)', '--tds-lesson-selected-hover':'var(--paper-2)',
'--tds-lesson-disabled':'var(--paper-2)', '--tds-lesson-disabled-ink':'var(--ink-muted)'}];
module.exports=renderToStaticMarkup(<>{variants.map((sx,index)=><Box key={index} data-chi9-tokens-only data-chi9-control-states data-fixture={index} sx={sx}><Controls/></Box>)}</>);`

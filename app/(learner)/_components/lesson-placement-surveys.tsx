'use client'
import {useEffect,useState} from 'react'
import {PlacementSurveys} from './placement-surveys'
import type {readPlacements} from '../../../surveys/runtime'
export function LessonPlacementSurveys({course,lesson}: {course:number;lesson:number}) {
  const [data,setData]=useState<{lesson:number;surveys:Awaited<ReturnType<typeof readPlacements>>}>()
  useEffect(()=>{
    const controller=new AbortController()
    fetch(`/admin/api/survey-placement-list?course=${course}&lesson=${lesson}`,{cache:'no-store',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw new Error('Unavailable');return response.json()})
      .then(surveys=>{if(!controller.signal.aborted)setData({lesson,surveys})})
      .catch(()=>{})
    return ()=>controller.abort()
  },[course,lesson])
  return data?.lesson===lesson?<PlacementSurveys surveys={data.surveys}/>:null
}

'use client'
import {useCallback,useEffect,useState} from 'react'
import {PlacementSurveys} from './placement-surveys'
import type {readPlacements} from '../../../surveys/runtime'
export function LessonPlacementSurveys({course,lesson}: {course:number;lesson:number}) {
  const [data,setData]=useState<{course:number;lesson:number;surveys:Awaited<ReturnType<typeof readPlacements>>}>()
  const [refreshKey,setRefreshKey]=useState(0)
  // Video lessons retain their client state across a server route refresh.
  const refetch=useCallback(()=>setRefreshKey(key=>key+1),[])
  useEffect(()=>{
    const controller=new AbortController()
    fetch(`/admin/api/survey-placement-list?course=${course}&lesson=${lesson}`,{cache:'no-store',signal:controller.signal})
      .then(async response=>{if(!response.ok)throw new Error('Unavailable');return response.json()})
      .then(surveys=>{if(!controller.signal.aborted)setData({course,lesson,surveys})})
      .catch(()=>{})
    return ()=>controller.abort()
  },[course,lesson,refreshKey])
  return data?.course===course&&data.lesson===lesson?<PlacementSurveys surveys={data.surveys} onComplete={refetch}/>:null
}

'use client'
export type DisplayPriceStage = {label:string;amount:number;note?:string}
export function WaitlistPriceStages({value,onChange,disabled}: {value:DisplayPriceStage[];onChange:(value:DisplayPriceStage[])=>void;disabled:boolean}) {
  function update(index:number, patch:Partial<DisplayPriceStage>) {onChange(value.map((stage,i)=>i===index?{...stage,...patch}:stage))}
  return <fieldset disabled={disabled}><legend>Display price stages (ILS)</legend>
    <p>Display only. These amounts never enable or configure checkout. Empty stages are hidden.</p>
    {value.map((stage,index)=><fieldset key={index}><legend>Stage {index+1}</legend>
      <label>Label<input dir="auto" value={stage.label} maxLength={200} onChange={event=>update(index,{label:event.target.value})}/></label>
      <label>Amount (ILS)<input type="number" min="0" max="99999999" step="0.01" value={stage.amount} onChange={event=>update(index,{amount:Number(event.target.value)})}/></label>
      <label>Optional note<input dir="auto" value={stage.note||''} maxLength={300} onChange={event=>update(index,{note:event.target.value})}/></label>
      <button type="button" onClick={()=>onChange(value.filter((_,i)=>i!==index))}>Remove stage</button>
    </fieldset>)}
    {value.length<2?<button type="button" onClick={()=>onChange([...value,{label:'',amount:0,note:''}])}>Add display stage</button>:null}
  </fieldset>
}

import {priceStagesSchema} from './schema.ts'
/** One display contract for the course and registration page. Never checkout input. */
export function PriceStages({stages}: {stages: unknown}) {
  const parsed = priceStagesSchema.safeParse(stages)
  if (!parsed.success || !parsed.data.length) return null
  return <div className="waitlist-price-stages" data-price-stages={parsed.data.length} dir="rtl">
    {parsed.data.map((stage, index) => <p key={index}><span>{stage.label}</span>{' '}<bdi>{stage.amount} ₪</bdi>{stage.note ? <small>{stage.note}</small> : null}</p>)}
  </div>
}

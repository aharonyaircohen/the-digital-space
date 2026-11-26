// Course and lesson primary keys are positive PostgreSQL serial values.
const serialMax = 2_147_483_647

export function learnerRecordId(text: string): number | null {
  if (!/^[1-9]\d{0,9}(?![\s\S])/.test(text)) return null
  const value = Number(text)
  return value <= serialMax ? value : null
}

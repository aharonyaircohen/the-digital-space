const allowedLayouts: readonly (readonly number[])[] = [
  [1,2,3,4,5,6,7,8,9,10],
  [5,10,20,30,40,50,60,70,80,100],
]

/** Validate an ordered, complete layout without changing persisted positions. */
export function assertChronicDehydration76Positions(positions: readonly number[]) {
  if (!allowedLayouts.some(layout => positions.length === layout.length
    && layout.every((position, index) => positions[index] === position))) {
    throw new Error('TASKS76_LESSON_POSITIONS_INVALID')
  }
}

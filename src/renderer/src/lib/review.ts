/** How many cards a review session graded: a card that Again brought back counts once. */
export function countReviewed(gradedIds: readonly number[]): number {
  return new Set(gradedIds).size
}

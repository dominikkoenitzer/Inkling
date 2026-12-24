type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

/**
 * Runs `save` when the window is about to close, and once more when the caller goes away:
 * a field that saves on blur gets no blur when the window closes or the view switches.
 * Returns the cleanup, for a `useEffect`.
 */
export function saveOnLeave(save: () => void, target: Target = window): () => void {
  target.addEventListener('beforeunload', save)
  return () => {
    target.removeEventListener('beforeunload', save)
    save()
  }
}

/** Material text fields keep the real <input> in shadow DOM; Enter often won't submit the form. */
export function submitFormOnEnter (event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  const host = event.currentTarget as HTMLElement | null
  if (!host || host.tagName === 'TEXTAREA') return
  event.preventDefault()
  host.closest('form')?.requestSubmit()
}

const TIMEOUT_MS = 5000

const INTERACTIVE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="link"], [role="checkbox"], [role="switch"], [role="option"]'

const matches = (text: string, name: string | RegExp) =>
  typeof name === 'string' ? text.trim() === name : name.test(text)

// Containers (dialog, tablist, region) are excluded by INTERACTIVE, so a regex can't hit an ancestor of the real control.
function find(root: HTMLElement, name: string | RegExp): HTMLElement | undefined {
  for (const el of root.querySelectorAll<HTMLElement>(INTERACTIVE)) {
    const label = el.getAttribute('aria-label') ?? el.textContent ?? ''
    const disabled = el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true'
    if (!disabled && el.getClientRects().length > 0 && matches(label, name)) return el
  }
  return undefined
}

/** Click the first enabled, visible button/link/tab-like element whose ARIA label or text matches. */
export async function clickByName(root: HTMLElement, name: string | RegExp): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const el = find(root, name)
    if (el) {
      // Radix triggers (tabs, menus) activate on mousedown, not click.
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }))
      }
      return
    }
    // Polling is inherently sequential.
    // oxlint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`clickByName: nothing named ${String(name)} within ${TIMEOUT_MS}ms`)
}

/** Resolve once `cond` is truthy; for state that lands after a click (a scan, a panel). */
export async function waitFor(cond: () => unknown): Promise<void> {
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    if (cond()) return
    // oxlint-disable-next-line no-await-in-loop
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`waitFor: ${cond.toString()} not met within ${TIMEOUT_MS}ms`)
}

/** Type into a text input found by CSS selector, the way a user would (React sees the change). */
export async function typeInto(root: HTMLElement, selector: string, value: string): Promise<void> {
  await waitFor(() => root.ownerDocument.querySelector(selector))
  const input = root.ownerDocument.querySelector<HTMLInputElement>(selector)!
  // React tracks the value through its own setter; the prototype's reaches the DOM underneath it.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Wait for `text` to be on the page and scroll the element that holds it into view. */
export async function scrollToText(root: HTMLElement, text: string): Promise<void> {
  const holder = () =>
    // The last match in document order is the innermost holder.
    [...root.ownerDocument.querySelectorAll<HTMLElement>('p, span, li, div')]
      .filter((el) => el.getClientRects().length > 0 && el.textContent?.includes(text))
      .at(-1)
  await waitFor(holder)
  holder()!.scrollIntoView({ block: 'center' })
}

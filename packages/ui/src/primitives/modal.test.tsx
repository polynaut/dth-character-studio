// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Modal } from './modal.tsx'

afterEach(cleanup)

function renderModal(onClose = vi.fn()) {
  const utils = render(
    <Modal open onClose={onClose} title="Dialog">
      <p>Body</p>
    </Modal>,
  )
  return { ...utils, onClose }
}

// One outside click the way a user makes it: the pointerdown, then the click
// Radix Dialog defers the dismiss to (its originalEvent stays the pointerdown
// the guards inspect). radix-ui 1.9 settles a SYNTHETIC click — `isTrusted`
// false, which is every `fireEvent` — one microtask later; a real click still
// dismisses synchronously. The helper waits that microtask out, so the "never
// dismisses" assertions below look AFTER Radix decided, not before.
async function clickOutside(target: Element = document.body) {
  fireEvent.pointerDown(target)
  fireEvent.click(target)
  await act(async () => {
    await Promise.resolve()
  })
}

describe('Modal', () => {
  it('swallows the backdrop click that re-focuses the window; the next one dismisses', async () => {
    const { onClose } = renderModal()
    // Radix arms its outside-pointerdown listener a tick after mount.
    await new Promise((resolve) => setTimeout(resolve, 0))
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    await clickOutside()
    expect(onClose).not.toHaveBeenCalled()
    await clickOutside()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a click inside a dismiss-exempt region (the host toasts) never dismisses', async () => {
    // Same hole as SidePanel's: the toaster mounts outside the Radix layer, so
    // dismissing the toast an action raised would close the dialog that raised
    // it. See overlay-exempt.ts.
    const toastLayer = document.createElement('div')
    toastLayer.setAttribute('data-overlay-dismiss-exempt', '')
    const toastClose = document.createElement('button')
    toastLayer.appendChild(toastClose)
    document.body.appendChild(toastLayer)
    try {
      const { onClose } = renderModal()
      await new Promise((resolve) => setTimeout(resolve, 0))
      await clickOutside(toastClose)
      expect(onClose).not.toHaveBeenCalled()
      await clickOutside()
      expect(onClose).toHaveBeenCalledTimes(1)
    } finally {
      toastLayer.remove()
    }
  })
})

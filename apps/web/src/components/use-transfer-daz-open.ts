import { useEffect, useState } from 'react'

import { transferDazRunning } from '#/lib/rom/api.ts'

/** Whether Daz Studio has to be closed before a run can start its own. Asked
 *  every second while `active`, so a button frees itself once Daz is closed. */
export function useTransferDazOpen(active: boolean): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!active) return
    let current = true
    const ask = () =>
      void transferDazRunning().then(
        (running) => current && setOpen(running),
        () => {},
      )
    ask()
    const timer = setInterval(ask, 1000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [active])
  return open
}

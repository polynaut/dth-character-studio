import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'

import { sceneWearablesSchema } from './native-types'

// Its own module so `attachments.ts` can read a scene: `generate.ts` imports that
// one, so living there made it a cycle.

/** The fitted (conformed) items of a scene `.duf` — the groom-suggestion source
 *  for the character editor. Best-effort by design: outside the desktop app, or
 *  when the scene can't be read, it returns an empty list with the reason in
 *  `error` — suggestions degrade, the editor never breaks. */
export async function sceneWearables({ data }: { data: unknown }) {
  const input = z.object({ scenePath: z.string().min(1) }).parse(data)
  if (!isTauri())
    return empty('not running in the desktop app')
  try {
    return sceneWearablesSchema.parse(await invoke('scene_wearables', { path: input.scenePath }))
  } catch (error) {
    return empty(error instanceof Error ? error.message : String(error))
  }
  function empty(error: string): z.infer<typeof sceneWearablesSchema> {
    return { items: [], figure: null, figures: [], animationFrames: 0, dials: [], error }
  }
}

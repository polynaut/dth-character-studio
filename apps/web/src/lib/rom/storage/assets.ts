// Sequential `await` in a loop is this module's normal shape, not an oversight:
// it is ORDERED filesystem work — a step reads, moves or overwrites what the
// step before it wrote, and the rule's advice (`Promise.all`) would race those
// against each other. Scoped off for the file rather than repeated at each
// loop; a loop here that genuinely CAN run in parallel should use `Promise.all`
// on its own merits.
/* oxlint-disable no-await-in-loop */
import { exists, mkdir, readTextFile, remove } from '@tauri-apps/plugin-fs'
import { z } from 'zod'

import { shapeTransferSchema } from '../shape-transfer.ts'
import { basename, join, writeTextFileAtomic } from './fs'

import type { Gender, GenesisVersion } from '@dth/rom'
import type { ShapeTransfer } from '../shape-transfer.ts'

// --- Assets ---------------------------------------------------------------
// A library of reusable Daz scenes ("assets") — starting points to build
// characters on. They live per level: globally in the app-data folder, or inside
// a project's folder, both under a hidden `.assets/` directory holding a small
// `assets.json` registry plus, for copied assets, the scene files themselves. A
// linked asset keeps its scene where it is and just records the path.

/**
 * What an asset points at. The first two are the project's **Attachments** tab,
 * `shape` is the **Assets** tab; they share one registry.
 *
 * `houdini-project` is a TEMPLATE `.hip` — a ready-made skeleton or material +
 * texture-baker setup the Utils drawer copies from. It is always LINKED, never
 * copied: moving a Houdini project safely needs every reference relative AND its
 * `$JOB` folder travelling with it, and neither can be verified here.
 *
 * `shape` is a Genesis 8 / 8.1 Daz scene kept for its BODY, the source of a
 * Shape Transfer to Genesis 9.
 */
export type AssetKind = 'daz-scene' | 'houdini-project' | 'shape'

/** What a shape is picked by, read from its scene's figure node when it is added. */
export interface ShapeInfo {
  genesis: Extract<GenesisVersion, 'G8' | 'G8.1'>
  gender: Gender
}

export interface DazAsset {
  id: string
  /** Which kind of file `scenePath` points at. Older registries have no `kind`
   *  and read as `daz-scene`, which is what they all were. */
  kind: AssetKind
  /** Set exactly when `kind` is `shape`. */
  shape?: ShapeInfo
  /** A shape's own Shape Transfer choices, by exact dial name: a Genesis 9 dial,
   *  or in the morph (see `transfer-plan.ts`). A `resetMorphs` list from before
   *  the dials were matched is ignored. */
  transferChoices?: Record<string, 'dial' | 'morph'>
  /** What a shape's transfers to Genesis 9 produced, one per morph name, the
   *  latest first. */
  transfers?: Array<ShapeTransfer>
  /** Display name (defaults to the scene's file name; user-editable). */
  name: string
  /** Absolute path to the asset's Daz scene (.duf) — inside `.assets` when copied,
   *  wherever the user picked it when linked. */
  scenePath: string
  description: string
  /** Subfolder under `.assets` the scene was copied into ('' = directly in
   *  `.assets`; unused for a linked asset). */
  subfolder: string
  /** true = scene lives outside `.assets` (linked in place); false = copied in. */
  linked: boolean
  createdAt: string
  updatedAt: string
}

/** The hidden `.assets` folder under a level root (the app-data dir, or a project). */
export function assetsDir(base: string): string {
  return join(base, '.assets')
}

function readShapeInfo(raw: unknown): ShapeInfo | null {
  const { genesis, gender } = (raw ?? {}) as Record<string, unknown>
  if (genesis !== 'G8' && genesis !== 'G8.1') return null
  if (gender !== 'female' && gender !== 'male') return null
  return { genesis, gender }
}

/** The kind fields of a registry entry. Anything unknown reads as a Daz scene —
 *  every registry written before Houdini templates existed held only those, and a
 *  shape without its generation and gender can't be offered as one. */
function readKind(
  a: Partial<DazAsset>,
): Pick<DazAsset, 'kind' | 'shape' | 'transferChoices' | 'transfers'> {
  if (a.kind === 'houdini-project') return { kind: 'houdini-project' }
  const shape = a.kind === 'shape' ? readShapeInfo(a.shape) : null
  if (!shape) return { kind: 'daz-scene' }
  const transferChoices = z
    .record(z.string(), z.enum(['dial', 'morph']))
    .safeParse(a.transferChoices).data
  const transfers = z.array(shapeTransferSchema).safeParse(a.transfers).data
  return {
    kind: 'shape',
    shape,
    ...(transferChoices && { transferChoices }),
    ...(transfers && { transfers }),
  }
}

async function readAssetRegistry(base: string): Promise<Array<DazAsset>> {
  try {
    const raw = JSON.parse(await readTextFile(join(assetsDir(base), 'assets.json')))
    if (!Array.isArray(raw)) return []
    return raw
      .filter(
        (a): a is Partial<DazAsset> & Pick<DazAsset, 'id' | 'scenePath'> =>
          a && typeof a.id === 'string' && typeof a.scenePath === 'string',
      )
      .map((a) => ({
        id: a.id,
        ...readKind(a),
        name: a.name ?? '',
        scenePath: a.scenePath,
        description: a.description ?? '',
        subfolder: a.subfolder ?? '',
        linked: a.linked ?? true,
        createdAt: a.createdAt ?? '',
        updatedAt: a.updatedAt ?? '',
      }))
  } catch {
    return []
  }
}

async function writeAssetRegistry(base: string, assets: Array<DazAsset>): Promise<void> {
  await mkdir(assetsDir(base), { recursive: true })
  await writeTextFileAtomic(
    join(assetsDir(base), 'assets.json'),
    JSON.stringify(assets, null, 2) + '\n',
  )
}

export async function listAssets(base: string): Promise<Array<DazAsset>> {
  return (await readAssetRegistry(base)).sort((a, b) => a.name.localeCompare(b.name))
}

// assets.json mutations are an unlocked read-modify-write on a file shared
// across windows — the same hazard the recents registry has (storage/projects.ts
// `mutateRecents`), with the same cure: serialize the mutations within this
// window and RE-READ fresh inside each queued step, so two overlapping calls
// (adding an asset while another dialog removes one) merge against the latest
// disk state instead of clobbering each other with stale snapshots.
let assetsMutationQueue: Promise<unknown> = Promise.resolve()

function queueAssetMutation<T>(step: () => Promise<T>): Promise<T> {
  const run = assetsMutationQueue.then(step)
  // The queue survives a failed step — the next mutation still runs.
  assetsMutationQueue = run.catch(() => {})
  return run
}

export async function addAsset(base: string, asset: DazAsset): Promise<DazAsset> {
  return queueAssetMutation(async () => {
    const assets = await readAssetRegistry(base)
    assets.push(asset)
    await writeAssetRegistry(base, assets)
    return asset
  })
}

/** Change what is stored ABOUT an asset. An asset removed meanwhile stays removed. */
export async function updateAsset(
  base: string,
  id: string,
  patch: Partial<Pick<DazAsset, 'transferChoices' | 'transfers'>>,
): Promise<void> {
  return queueAssetMutation(async () => {
    const assets = await readAssetRegistry(base)
    const updatedAt = new Date().toISOString()
    await writeAssetRegistry(
      base,
      assets.map((a) => (a.id === id ? { ...a, ...patch, updatedAt } : a)),
    )
  })
}

export async function removeAsset(
  base: string,
  id: string,
  opts: { keepFiles?: boolean } = {},
): Promise<void> {
  return queueAssetMutation(async () => {
    const assets = await readAssetRegistry(base)
    const asset = assets.find((a) => a.id === id)
    if (!asset) return
    // A copied asset owns its scene files under `.assets` — remove them unless the
    // caller opts to keep them. A linked asset points outside `.assets`, so its
    // source is never touched.
    if (!asset.linked && !opts.keepFiles) {
      const dir = asset.subfolder ? join(assetsDir(base), asset.subfolder) : assetsDir(base)
      const duf = basename(asset.scenePath)
      const stem = duf.replace(/\.duf$/i, '')
      for (const sidecar of [duf, `${duf}.png`, `${duf}.tip.png`, `${stem}.tip.png`, `${stem}.png`]) {
        const p = join(dir, sidecar)
        try {
          if (await exists(p)) await remove(p)
        } catch {
          // leave a stray file rather than failing the delete
        }
      }
    }
    await writeAssetRegistry(
      base,
      assets.filter((a) => a.id !== id),
    )
  })
}

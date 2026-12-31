import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { POSE_ASSET_TEMPLATES, poseAssetCsvFingerprint } from './csv'
import { csvFingerprint, POSE_ASSET_CSV_REVISION } from './csv-fingerprint'

/** The golden CSV and the fingerprint it was last accepted with. */
const ACCEPTED = { goldenCsv: 'cc1454c16b383293', fingerprint: '1f7e6610' }

describe('poseAssetCsvFingerprint', () => {
  it('covers every template in the folder', () => {
    const onDisk = readdirSync(join(import.meta.dirname, 'templates')).filter((f) => f.endsWith('.csv'))
    expect(Object.keys(POSE_ASSET_TEMPLATES).sort()).toEqual(onDisk.sort())
  })

  it('changes when one value in any template changes', () => {
    for (const [name, text] of Object.entries(POSE_ASSET_TEMPLATES)) {
      const edited = { ...POSE_ASSET_TEMPLATES, [name]: text.replace('0', '1') }
      expect(edited[name]).not.toBe(text)
      expect(csvFingerprint(edited), name).not.toBe(poseAssetCsvFingerprint())
    }
  })

  it('changes with the revision', () => {
    expect(csvFingerprint(POSE_ASSET_TEMPLATES, POSE_ASSET_CSV_REVISION + 1)).not.toBe(
      poseAssetCsvFingerprint(),
    )
  })

  it('ignores line endings', () => {
    const crlf = Object.fromEntries(
      Object.entries(POSE_ASSET_TEMPLATES).map(([k, v]) => [k, v.replace(/\r?\n/g, '\r\n')]),
    )
    expect(csvFingerprint(crlf)).toBe(poseAssetCsvFingerprint())
  })

  // A csv.ts change without a revision bump would never reach existing characters.
  it('changes whenever the golden CSV does', () => {
    const golden = readFileSync(join(import.meta.dirname, '__golden__/ElectraG9_pose_asset.csv'), 'utf8')
    const goldenCsv = createHash('sha256').update(golden.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16)
    const fingerprint = poseAssetCsvFingerprint()
    if (goldenCsv !== ACCEPTED.goldenCsv) {
      expect(
        fingerprint,
        'The CSV output changed but its fingerprint did not: bump POSE_ASSET_CSV_REVISION in csv-fingerprint.ts.',
      ).not.toBe(ACCEPTED.fingerprint)
    }
    expect({ goldenCsv, fingerprint }, 'Copy the new values into ACCEPTED.').toEqual(ACCEPTED)
  })
})

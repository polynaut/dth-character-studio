/**
 * Bump when `csv.ts` writes different rows for the same character and the same
 * templates. A changed template needs no bump: its text is in the fingerprint.
 */
export const POSE_ASSET_CSV_REVISION = 1

/**
 * FNV-1a over the revision and the templates (file name -> text). Not a security
 * hash. Line endings are normalized, so a checkout's autocrlf can't change it.
 * No `?raw` imports here: the smoke fixtures compute the same value in node.
 */
export function csvFingerprint(
  templates: Readonly<Record<string, string>>,
  revision: number = POSE_ASSET_CSV_REVISION,
): string {
  let hash = 0x811c9dc5
  const add = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
  }
  add(`${revision}\0`)
  for (const name of Object.keys(templates).sort()) {
    add(`${name}\0${templates[name].replace(/\r\n/g, '\n')}\0`)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

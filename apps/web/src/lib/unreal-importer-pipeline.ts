/**
 * The one project setting a `.dth` import needs: Unreal's Interchange framework
 * has to be told to run DazToHue's two pipelines for a `.dth` file. Without it
 * an import runs and creates nothing. By hand that is Project Settings →
 * Interchange; this writes the same thing into the project's config.
 *
 * It is ONE ini value, `ContentImportSettings`, holding every import pipeline of
 * the project as a nested struct. So the entry is inserted into the value that
 * is in force, never written from a template: a template would undo the
 * project's own pipelines, and the default differs per engine version (5.8 adds
 * FBX and OBJ entries that 5.7 lacks).
 */

const SECTION = '[/script/interchangeengine.interchangeprojectsettings]'
const KEY = 'ContentImportSettings='
const TRANSLATOR = '/Script/DazToHueImporter.DazToHueTranslator'
const PIPELINES = [
  '/DazToHue/Interchange/DazToHueObjectPipeline.DazToHueObjectPipeline',
  '/DazToHue/Interchange/DazToHueImporterPipeline.DazToHueImporterPipeline',
]
/** Exactly what Unreal itself saves (read off a project mapped by hand, 5.8). */
const ENTRY = `(Translator="${TRANSLATOR}",Pipelines=(${PIPELINES.map((p) => `"${p}"`).join(',')}))`

/** Index of the `)` closing the `(` at `open`, skipping quoted text; -1 when
 *  unbalanced. */
function closingParen(text: string, open: number): number {
  let depth = 0
  let quoted = false
  for (let i = open; i < text.length; i++) {
    const char = text[i]
    if (char === '"') quoted = !quoted
    if (quoted) continue
    if (char === '(') depth++
    if (char === ')' && --depth === 0) return i
  }
  return -1
}

/** Where the section's `ContentImportSettings` line sits, if there is one. The
 *  LAST one wins, as it does in Unreal. */
function findSettings(lines: ReadonlyArray<string>): { section: number; line: number } {
  let inSection = false
  let section = -1
  let line = -1
  lines.forEach((raw, i) => {
    const text = raw.trim()
    if (text.startsWith('[')) {
      inSection = text.toLowerCase() === SECTION
      if (inSection) section = i
    } else if (inSection && text.startsWith(KEY)) line = i
  })
  return { section, line }
}

/** The `ContentImportSettings` value of an ini file, or null when it sets none. */
export function contentImportSettings(ini: string): string | null {
  const lines = ini.split(/\r?\n/)
  const { line } = findSettings(lines)
  return line < 0 ? null : lines[line].trim().slice(KEY.length)
}

/** The struct of the "Assets" stack — the one a content import uses — as the
 *  positions of its opening and closing paren. */
function assetsStack(value: string): { open: number; close: number } | null {
  const match = /\(\s*"Assets"\s*,\s*\(/.exec(value)
  if (!match) return null
  const open = match.index + match[0].length - 1
  const close = closingParen(value, open)
  return close < 0 ? null : { open, close }
}

/** The DazToHue entry already in the "Assets" stack, or null. */
function existingEntry(value: string): { open: number; close: number } | null {
  const stack = assetsStack(value)
  if (!stack) return null
  const at = value.indexOf(`(Translator="${TRANSLATOR}"`, stack.open)
  if (at < 0 || at > stack.close) return null
  const close = closingParen(value, at)
  return close < 0 ? null : { open: at, close }
}

/** Whether these settings send a `.dth` through both DazToHue pipelines. */
export function hasDazToHuePipelines(value: string): boolean {
  const entry = existingEntry(value)
  if (!entry) return false
  const text = value.slice(entry.open, entry.close + 1)
  return PIPELINES.every((pipeline) => text.includes(`"${pipeline}"`))
}

/** The same settings with the DazToHue entry in place; everything else is kept
 *  character for character. Throws when the value isn't shaped as expected —
 *  a guess here could disable every import in the project. */
export function withDazToHuePipelines(value: string): string {
  if (hasDazToHuePipelines(value)) return value
  const old = existingEntry(value)
  if (old) return value.slice(0, old.open) + ENTRY + value.slice(old.close + 1)
  const stack = assetsStack(value)
  if (!stack) throw new Error('Unreal’s import settings have an unexpected format — nothing was changed.')
  const list = value.indexOf('PerTranslatorPipelines=(', stack.open)
  if (list < 0 || list > stack.close) {
    return `${value.slice(0, stack.close)},PerTranslatorPipelines=(${ENTRY})${value.slice(stack.close)}`
  }
  const listOpen = list + 'PerTranslatorPipelines='.length
  const listClose = closingParen(value, listOpen)
  const comma = value.slice(listOpen + 1, listClose).trim() === '' ? '' : ','
  return value.slice(0, listClose) + comma + ENTRY + value.slice(listClose)
}

/** `ini` with its `ContentImportSettings` set to `value`, line endings and all
 *  other lines kept. */
export function setContentImportSettings(ini: string, value: string): string {
  const eol = ini.includes('\r\n') ? '\r\n' : '\n'
  const lines = ini.split(/\r?\n/)
  const { section, line } = findSettings(lines)
  if (line >= 0) lines[line] = KEY + value
  else if (section >= 0) lines.splice(section + 1, 0, KEY + value)
  else {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
    if (lines.length > 0) lines.push('')
    lines.push('[/Script/InterchangeEngine.InterchangeProjectSettings]', KEY + value, '')
  }
  return lines.join(eol)
}

/** `local` = set only in this computer's `Saved/` files, where Unreal's Project
 *  Settings page can put it: imports work here, but not in a copy of the
 *  project or a fresh checkout. */
export type ImporterPipelineState = 'installed' | 'local' | 'missing'

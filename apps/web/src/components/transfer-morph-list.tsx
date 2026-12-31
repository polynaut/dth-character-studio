import { useMemo } from 'react'
import { Plus } from 'lucide-react'

import { Button } from '@dth/ui'
import { MorphNameCell, morphFieldClass } from '#/components/rom/morph-name-cell.tsx'
import { matchingTransferDials } from '#/lib/rom/transfer-morphs.ts'

import type { MorphIndexEntry } from '#/lib/rom/api.ts'

/**
 * What one transfer-morph entry would actually DO — the dials of the merged
 * G8/G8.1 morph index it contains-matches (`matchingTransferDials`, the TS
 * mirror of the baked script's rule), rendered as the same small info line the
 * character editor's Advanced-options morph fields carry. With no index built
 * yet there is nothing honest to say per row (the section says so once); an
 * entry that matches nothing is called out rather than left looking covered.
 */
function TransferMatchInfo({
  entry,
  index,
  verb,
}: {
  entry: string
  index: ReadonlyArray<MorphIndexEntry>
  verb: string
}) {
  const matches = useMemo(() => matchingTransferDials(entry, index), [entry, index])
  if (index.length === 0 || entry.trim() === '') return null
  if (matches.length === 0) {
    return (
      <p className="mt-1 pl-1 text-xs text-muted-foreground/70 italic">
        Matches no dial in the scanned G8/8.1 index.
      </p>
    )
  }
  const shown = matches.slice(0, 3).map((m) => m.label)
  return (
    <p className="mt-1 pl-1 text-xs text-muted-foreground">
      {verb} {matches.length} dial{matches.length === 1 ? '' : 's'}: {shown.join(', ')}
      {matches.length > 3 ? ` +${matches.length - 3} more` : ''}
    </p>
  )
}

/**
 * An editable list of morphs to reset before a transfer to Genesis 9: Settings →
 * Daz scripts edits `prepareTransferMorphs`, the Shape Transfer dialog a shape's
 * own copy of it. Each row is the same morph autocomplete the character editor's
 * Advanced options use ({@link MorphNameCell}, fed by the MorphIndexProvider
 * around it), with the match preview underneath. Free text still commits as typed —
 * the entries are contains-patterns, not necessarily exact dial names.
 */
export function TransferMorphList({
  entries,
  index,
  reset,
  verb = 'Zeroes',
  addLabel = 'Add a morph',
  entryLabel = 'Morph entry',
  onChange,
}: {
  entries: Array<string>
  /** The G8 / G8.1 morph index — the match preview's ground truth. */
  index: ReadonlyArray<MorphIndexEntry>
  /** The list the reset button goes back to. */
  reset: { label: string; entries: ReadonlyArray<string> }
  /** What the list does to the dials an entry matches, for the preview line. */
  verb?: string
  /** The add button and each entry's accessible name, told apart where two lists share a page. */
  addLabel?: string
  entryLabel?: string
  onChange: (entries: Array<string>) => void
}) {
  return (
    <>
      {entries.map((entry, i) => (
        <div key={i} className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <MorphNameCell
              value={entry}
              placeholder="Breasts Size"
              ariaLabel={`${entryLabel} ${i + 1}`}
              inputClassName={morphFieldClass}
              onCommit={(name) => onChange(entries.map((m, mi) => (mi === i ? name : m)))}
              // A pick inserts the INTERNAL name — the most precise pattern the
              // contains-match can carry (the suggestion's node is meaningless
              // here: the script walks whatever figure is selected in Daz).
              onPick={(picked) => onChange(entries.map((m, mi) => (mi === i ? picked.name : m)))}
            />
            <TransferMatchInfo entry={entry} index={index} verb={verb} />
          </div>
          <Button
            variant="ghost"
            className="text-muted-foreground"
            onClick={() => onChange(entries.filter((_, mi) => mi !== i))}
          >
            Remove
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-dashed text-muted-foreground"
          onClick={() => onChange([...entries, ''])}
        >
          <Plus /> {addLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => onChange([...reset.entries])}
        >
          {reset.label}
        </Button>
      </div>
    </>
  )
}

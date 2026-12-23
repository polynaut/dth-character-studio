import overview from './agent-overview.md?raw'

// What an agent can read about DazToHue and the studio: one overview written
// for agents, and the PUBLIC user guide (`docs/guide`) verbatim.
//
// The guide pages are imported, not copied — a second copy would be a second
// truth, and the guide is the one the `refresh-docs` ritual keeps current.
// Lazy on purpose: ~130 KB of Markdown belongs in its own chunks, loaded the
// first time an agent asks, never in the app's startup bundle.
//
// ONLY `docs/guide`. The `.ai/` docs and anything private stay out: what this
// serves leaves the machine in a model's context.
const pageLoaders = import.meta.glob<string>('../../../../../docs/guide/*.md', {
  query: '?raw',
  import: 'default',
})

/** The public site the guide is published on — where its images live. */
export const GUIDE_URL = 'https://polynaut.github.io/dth-character-studio/guide/'

export const OVERVIEW_TOPIC = 'overview'

export interface GuidePage {
  topic: string
  title: string
  text: string
}

/** `…/docs/guide/04-first-character.md` → `first-character`. The step number
 *  is reading order, not identity — a page keeps its topic when the guide is
 *  re-ordered. */
export function topicOf(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  return file.replace(/^\d+-/, '').toLowerCase()
}

/** A page's first `# ` heading, else its topic. */
export function titleOf(text: string, fallback: string): string {
  const heading = text.split('\n').find((line) => line.startsWith('# '))
  return heading ? heading.slice(2).trim() : fallback
}

let loaded: Promise<Array<GuidePage>> | undefined

/** Every page, the overview first, then the guide in its own file order (the
 *  numbered steps sort ahead of the optional pages). */
export function guidePages(): Promise<Array<GuidePage>> {
  loaded ??= (async () => {
    const paths = Object.keys(pageLoaders)
      // The guide's README is its table of contents — the topic list is ours.
      .filter((path) => topicOf(path) !== 'readme')
      .sort()
    const pages = await Promise.all(
      paths.map(async (path) => {
        const text = (await pageLoaders[path]()).replace(/\r\n/g, '\n')
        const topic = topicOf(path)
        return { topic, title: titleOf(text, topic), text }
      }),
    )
    const first = overview.replace(/\r\n/g, '\n')
    return [{ topic: OVERVIEW_TOPIC, title: titleOf(first, OVERVIEW_TOPIC), text: first }, ...pages]
  })()
  return loaded
}

export interface GuideSection {
  topic: string
  /** The `## ` heading the match sits under; the page title for its intro. */
  heading: string
  excerpt: string
}

const EXCERPT_CHARS = 700
const MAX_HITS = 8

/** A page cut at its `## ` headings — the unit a search answers in. */
export function sectionsOf(page: GuidePage): Array<{ heading: string; text: string }> {
  const sections: Array<{ heading: string; lines: Array<string> }> = [
    { heading: page.title, lines: [] },
  ]
  for (const line of page.text.split('\n')) {
    if (line.startsWith('## ')) sections.push({ heading: line.slice(3).trim(), lines: [] })
    else sections[sections.length - 1].lines.push(line)
  }
  return sections
    .map((section) => ({ heading: section.heading, text: section.lines.join('\n').trim() }))
    .filter((section) => section.text !== '')
}

/**
 * The sections that mention EVERY word of the query (case-insensitive), with
 * the text around the first hit. Capped: a search is for finding the page to
 * read, and an uncapped one would hand a model the whole guide for "the".
 */
export function searchGuide(
  pages: ReadonlyArray<GuidePage>,
  query: string,
): { hits: Array<GuideSection>; more: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { hits: [], more: 0 }
  const all: Array<GuideSection> = []
  for (const page of pages) {
    for (const section of sectionsOf(page)) {
      const haystack = `${section.heading}\n${section.text}`.toLowerCase()
      if (!words.every((word) => haystack.includes(word))) continue
      const at = Math.max(0, section.text.toLowerCase().indexOf(words[0]))
      const start = Math.max(0, at - EXCERPT_CHARS / 3)
      const slice = section.text.slice(start, start + EXCERPT_CHARS)
      all.push({
        topic: page.topic,
        heading: section.heading,
        excerpt: `${start > 0 ? '…' : ''}${slice}${start + EXCERPT_CHARS < section.text.length ? '…' : ''}`,
      })
    }
  }
  return { hits: all.slice(0, MAX_HITS), more: Math.max(0, all.length - MAX_HITS) }
}

// Raw text import of a Markdown page (Vite `?raw`) — the MCP guide tool serves
// the user guide's own pages.
declare module '*.md?raw' {
  const content: string
  export default content
}

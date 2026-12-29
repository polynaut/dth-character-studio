import { useCallback, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { toast } from 'sonner'

import {
  Button,
  Input,
  Label,
  Section,
  StatusIndicator,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useRefetchOnFocus,
} from '@dth/ui'
import { configureMcpServer, fetchMcpServerState } from '#/lib/rom/api.ts'
import { useConfirm } from '#/lib/use-confirm.tsx'

import type { McpServerState } from '#/lib/rom/api.ts'

/** The name the client command registers the server under. */
const SERVER_NAME = 'dth-studio'

const PORT_INPUT_ID = 'mcp-port'

function serverUrl(port: number): string {
  return `http://127.0.0.1:${port}/mcp`
}

/**
 * The agent clients the section has ready-made setup text for. Each client
 * keeps its MCP servers in its own configuration, so one studio is set up once
 * per client (not once per model).
 *
 * Codex has no command-line flag for a fixed header (`codex mcp add` only reads
 * a bearer token from an environment variable), so it gets the configuration
 * entry instead of a command.
 */
export const MCP_CLIENTS = [
  {
    id: 'claude',
    label: 'Claude Code',
    hint: 'Run this once in a terminal.',
    copyLabel: 'Copy command',
    setup: (port: number, token: string) =>
      `claude mcp add --transport http ${SERVER_NAME} ${serverUrl(port)} --header "Authorization: Bearer ${token}"`,
  },
  {
    id: 'codex',
    label: 'Codex',
    hint: 'Add this to the file config.toml in the .codex folder of your user folder.',
    copyLabel: 'Copy entry',
    setup: (port: number, token: string) =>
      `[mcp_servers.${SERVER_NAME}]\nurl = "${serverUrl(port)}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
  },
  {
    id: 'grok',
    label: 'Grok',
    hint: 'Run this once in a terminal.',
    copyLabel: 'Copy command',
    setup: (port: number, token: string) =>
      `grok mcp add --transport http ${SERVER_NAME} ${serverUrl(port)} --header "Authorization: Bearer ${token}"`,
  },
] as const

export type McpClientId = (typeof MCP_CLIENTS)[number]['id']

/** The setup text (a command, or a configuration entry) for one client. */
export function mcpClientSetup(client: McpClientId, port: number, token: string): string {
  return MCP_CLIENTS.find((entry) => entry.id === client)!.setup(port, token)
}

/**
 * "MCP server" section (Settings → MCP server) — the switch for the studio's own
 * MCP server, its port, and the command that connects a client to it.
 *
 * Unlike the rest of the page this section does NOT ride the Save button: each
 * change is written and applied at once, and the line under the switch shows
 * what the server is actually doing. A switch that is on in a form while the
 * server is off in the process is a state nobody could act on.
 */
export function McpSection() {
  const confirm = useConfirm()
  const [state, setState] = useState<McpServerState | null>(null)
  const [busy, setBusy] = useState(false)
  /** The port field's text — committed on blur/Enter, not per keystroke (each
   *  commit restarts the server). */
  const [portText, setPortText] = useState('')
  const [client, setClient] = useState<McpClientId>('claude')
  const [copied, setCopied] = useState(false)

  async function copySetup(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Could not copy — select the text and copy it by hand.')
    }
  }

  const load = useCallback(async () => {
    try {
      const next = await fetchMcpServerState()
      setState(next)
      // A refocus must not replace a port the user is in the middle of typing.
      if (document.activeElement?.id !== PORT_INPUT_ID) setPortText(String(next.port))
    } catch {
      // settings unreadable — the page's own startup toast already says so
    }
  }, [])

  // On mount, and on refocus: another window may have switched it meanwhile.
  useRefetchOnFocus(
    () => {
      void load()
    },
    [load],
    { immediate: true },
  )

  async function apply(change: { enabled?: boolean; port?: number; newToken?: boolean }) {
    setBusy(true)
    try {
      const next = await configureMcpServer({ data: change })
      setState(next)
      setPortText(String(next.port))
      if (next.enabled && !next.status.running && next.status.error) {
        toast.error(`The MCP server could not start: ${next.status.error}`)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function commitPort() {
    if (!state) return
    const port = Number(portText)
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      toast.error('The port must be a whole number between 1024 and 65535.')
      setPortText(String(state.port))
      return
    }
    if (port !== state.port) void apply({ port })
  }

  async function onNewToken() {
    const ok = await confirm(
      'Every client connected with the current token stops working until it is set up again with the new command.',
      { title: 'Replace the access token?', confirmLabel: 'Replace token' },
    )
    if (ok) void apply({ newToken: true })
  }

  const enabled = state?.enabled ?? false
  const running = state?.status.running ?? false

  return (
    <Section
      title="MCP server"
      info={
        <>
            Lets an AI agent on this computer (Claude Code, Codex, Grok, or any other MCP client) work with the
            studio while it is running: look up projects, characters and ROM frame numbers, change
            a character and regenerate its files. Off unless you switch it on. It listens on this
            computer only, and a client needs the access token below.
        </>
      }
      actions={
        <Switch
          checked={enabled}
          disabled={busy || state === null}
          onCheckedChange={(checked) => void apply({ enabled: checked })}
          aria-label="MCP server"
        />
      }
    >

      {enabled && state && (
        <>
          {running ? (
            <p className="text-sm text-muted-foreground">
              Running on this computer, port {state.status.port}.
            </p>
          ) : (
            <StatusIndicator tone="warning" className="flex">
              Not running
              {state.status.error ? ` — ${state.status.error}` : ''}. Another program may be
              using the port; try a different one.
            </StatusIndicator>
          )}

          <div className="flex items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={PORT_INPUT_ID}>Port</Label>
              <Input
                id={PORT_INPUT_ID}
                className="w-28"
                inputMode="numeric"
                value={portText}
                disabled={busy}
                onChange={(event) => setPortText(event.target.value)}
                onBlur={commitPort}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            </div>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void onNewToken()}>
              Replace access token
            </Button>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Connect an agent</p>
            <p className="text-xs text-muted-foreground">
              Set it up once for each agent program you use. The text contains the access token —
              treat it like a password.
            </p>
            <Tabs
              value={client}
              onValueChange={(next) => {
                setClient(next as McpClientId)
                setCopied(false)
              }}
              className="gap-1.5"
            >
              <TabsList aria-label="Agent program">
                {MCP_CLIENTS.map((entry) => (
                  <TabsTrigger key={entry.id} value={entry.id}>
                    {entry.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {MCP_CLIENTS.map((entry) => {
                const text = entry.setup(state.port, state.token)
                return (
                  <TabsContent key={entry.id} value={entry.id} className="space-y-1.5">
                    <p className="text-xs text-muted-foreground">{entry.hint}</p>
                    <code className="block rounded bg-muted px-2 py-1.5 text-xs break-all whitespace-pre-wrap text-foreground select-all">
                      {text}
                    </code>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copySetup(text)}
                    >
                      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {copied ? 'Copied' : entry.copyLabel}
                    </Button>
                  </TabsContent>
                )
              })}
            </Tabs>
            <p className="text-xs text-muted-foreground">
              Other clients: Streamable HTTP at{' '}
              <code className="rounded bg-muted px-1 py-0.5">
                http://127.0.0.1:{state.port}/mcp
              </code>{' '}
              with the header <code className="rounded bg-muted px-1 py-0.5">Authorization: Bearer …</code>
            </p>
          </div>
        </>
      )}
    </Section>
  )
}

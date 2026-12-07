import { useCallback, useState } from 'react'
import { AlertTriangle, Check, Copy } from 'lucide-react'
import { toast } from 'sonner'

import { Button, InfoPopup, Input, Label, Switch, useRefetchOnFocus } from '@dth/ui'
import { configureMcpServer, fetchMcpServerState } from '#/lib/rom/api.ts'
import { useConfirm } from '#/lib/use-confirm.tsx'

import type { McpServerState } from '#/lib/rom/api.ts'

/** The name the client command registers the server under. */
const SERVER_NAME = 'dth-studio'

const PORT_INPUT_ID = 'mcp-port'

/** The one-line command that connects Claude Code to this studio. */
export function mcpClientCommand(port: number, token: string): string {
  return `claude mcp add --transport http ${SERVER_NAME} http://127.0.0.1:${port}/mcp --header "Authorization: Bearer ${token}"`
}

/**
 * "MCP server" section (Settings → General) — the switch for the studio's own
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
  const [copied, setCopied] = useState(false)

  async function copyCommand(command: string) {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Could not copy — select the command and copy it by hand.')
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
    <section className="space-y-4 rounded-lg border bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex w-fit items-center gap-1 font-semibold">
          MCP server
          <InfoPopup label="MCP server — more information">
            Lets an AI agent on this computer (Claude Code, or any other MCP client) work with the
            studio while it is running: look up projects, characters and ROM frame numbers, change
            a character and regenerate its files. Off unless you switch it on. It listens on this
            computer only, and a client needs the access token below.
          </InfoPopup>
        </h2>
        <Switch
          checked={enabled}
          disabled={busy || state === null}
          onCheckedChange={(checked) => void apply({ enabled: checked })}
          aria-label="MCP server"
        />
      </div>

      {enabled && state && (
        <>
          {running ? (
            <p className="text-sm text-muted-foreground">
              Running on this computer, port {state.status.port}.
            </p>
          ) : (
            <p className="flex items-start gap-2 text-sm text-amber-400">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                Not running
                {state.status.error ? ` — ${state.status.error}` : ''}. Another program may be
                using the port; try a different one.
              </span>
            </p>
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
            <p className="text-sm font-medium">Connect Claude Code</p>
            <p className="text-xs text-muted-foreground">
              Run this once in a terminal. It contains the access token — treat it like a
              password.
            </p>
            <code className="block rounded bg-muted px-2 py-1.5 text-xs break-all text-foreground select-all">
              {mcpClientCommand(state.port, state.token)}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copyCommand(mcpClientCommand(state.port, state.token))}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? 'Copied' : 'Copy command'}
            </Button>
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
    </section>
  )
}

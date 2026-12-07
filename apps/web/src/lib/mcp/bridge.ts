import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { z } from 'zod'

import { applyMcpSettings, getActiveProjectDir } from '#/lib/rom/api.ts'
import { UnknownToolError, callTool, listTools } from './tools.ts'

import type { ToolContext } from './tools.ts'

// This window's end of the MCP server. The native side (apps/desktop/src/mcp.rs)
// owns the socket and the protocol; it forwards `tools/list` and `tools/call`
// to ONE window as an `mcp-request` event, and that window answers with
// `mcp_respond`. The tools themselves are lib/mcp/tools.ts.

/** The event name — `REQUEST_EVENT` in mcp.rs. */
const REQUEST_EVENT = 'mcp-request'

const requestSchema = z.object({
  id: z.number(),
  kind: z.enum(['list', 'call']),
  params: z.unknown(),
})

const callParams = z.object({ name: z.string(), arguments: z.unknown().optional() })

/** The slice of the router the tools need — structural, so this module does
 *  not import the route tree. */
export interface BridgeRouter {
  invalidate: () => Promise<unknown>
  navigate: (options: never) => Promise<unknown>
}

async function respond(id: number, ok: boolean, payload: unknown): Promise<void> {
  try {
    await invoke('mcp_respond', { id, ok, payload })
  } catch {
    // The server went away mid-call (switched off in Settings) — nobody is
    // waiting for this answer any more.
  }
}

/**
 * Start answering MCP requests in this window, and bring the server in line
 * with settings.json. Call once, after the app has mounted. A no-op in a plain
 * browser. Never throws: a window must start whether or not the server can.
 */
export async function startMcpBridge(router: BridgeRouter): Promise<void> {
  if (!isTauri()) return
  const context: ToolContext = {
    invalidate: () => void router.invalidate(),
    navigate: async ({ projectId, characterId }) => {
      const navigate = router.navigate as (options: unknown) => Promise<unknown>
      await navigate(
        characterId === undefined
          ? { to: '/projects/$projectId', params: { projectId } }
          : {
              to: '/projects/$projectId/characters/$characterId',
              params: { projectId, characterId },
            },
      )
    },
    activeProjectDir: getActiveProjectDir,
  }
  try {
    // The WINDOW's own listener, not the global `listen`: a global listener
    // also receives events the native side addressed to another window
    // (measured — with two windows open both answered, and whichever was
    // first won, so a call landed in a window showing the wrong project).
    await getCurrentWebviewWindow().listen(REQUEST_EVENT, (event) => {
      const request = requestSchema.safeParse(event.payload)
      if (!request.success) return
      const { id, kind, params } = request.data
      void (async () => {
        if (kind === 'list') return respond(id, true, listTools())
        const call = callParams.safeParse(params)
        if (!call.success) {
          return respond(id, false, { message: 'tools/call needs a tool name' })
        }
        try {
          return await respond(
            id,
            true,
            await callTool(call.data.name, call.data.arguments, context),
          )
        } catch (e) {
          const message =
            e instanceof UnknownToolError ? e.message : `the call failed: ${String(e)}`
          return respond(id, false, { message })
        }
      })()
    })
    // Only now may the native side hand this window a request.
    await invoke('mcp_bridge_ready')
    await applyMcpSettings()
  } catch {
    // No native layer for it (an older shell) — the studio works without.
  }
}

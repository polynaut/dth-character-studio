import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'

import * as storage from '../storage'
import { mcpStatusSchema } from './native-types'
import type { McpStatus } from './native-types'

// The studio's own MCP server — the SETTINGS half: switching it on and off,
// its port and its access token. The server itself is `apps/desktop/src/mcp.rs`
// and the tools it serves are `lib/mcp/tools.ts`.
//
// These three fields are written straight to disk by the Settings card (the way
// activating an installation is), not through the page's Save button: a server
// that is "on" in a form and off in the process is a state nobody can reason
// about, and the card shows the server's real status right beside the switch.

const NOT_RUNNING: McpStatus = { running: false, port: 0, error: '' }

/** What the Settings card renders. */
export interface McpServerState {
  enabled: boolean
  port: number
  /** The bearer token — a secret; shown only inside the copyable client command. */
  token: string
  status: McpStatus
}

/** 32 random bytes, hex — the bearer token a client presents. */
function newToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function configure(settings: storage.StudioSettings): Promise<McpStatus> {
  if (!isTauri()) return NOT_RUNNING
  return mcpStatusSchema.parse(
    await invoke('mcp_configure', {
      config: {
        enabled: settings.mcpEnabled && settings.mcpToken !== '',
        port: settings.mcpPort,
        token: settings.mcpToken,
      },
    }),
  )
}

/**
 * Bring the server in line with settings.json. Every window calls this once at
 * startup; the native side is idempotent, so only the first call starts
 * anything. Never throws — a server that cannot start must not cost a window
 * its launch; the Settings card is where the reason shows.
 */
export async function applyMcpSettings(): Promise<McpStatus> {
  try {
    return await configure(await storage.getSettings())
  } catch (e) {
    return { ...NOT_RUNNING, error: e instanceof Error ? e.message : String(e) }
  }
}

/** The server's settings + live status, for the Settings card. */
export async function fetchMcpServerState(): Promise<McpServerState> {
  const settings = await storage.getSettings()
  let status = NOT_RUNNING
  if (isTauri()) {
    try {
      status = mcpStatusSchema.parse(await invoke('mcp_status'))
    } catch {
      // an older native layer / the smoke fake — reads as "not running"
    }
  }
  return {
    enabled: settings.mcpEnabled,
    port: settings.mcpPort,
    token: settings.mcpToken,
    status,
  }
}

const configureInput = z.object({
  enabled: z.boolean().optional(),
  port: z.number().int().min(1024).max(65535).optional(),
  /** Replace the token — every client configured with the old one is locked out. */
  newToken: z.boolean().optional(),
})

/**
 * Change the server's settings, persist them and apply them to the running
 * server in one step. Only the three MCP fields are written, on top of a fresh
 * read — the Settings page's own pending edits (and other windows' saves) are
 * left alone. The first switch-on mints the token.
 */
export async function configureMcpServer({ data }: { data: unknown }): Promise<McpServerState> {
  const input = configureInput.parse(data)
  const disk = await storage.getSettings()
  const enabled = input.enabled ?? disk.mcpEnabled
  const next: storage.StudioSettings = {
    ...disk,
    mcpEnabled: enabled,
    mcpPort: input.port ?? disk.mcpPort,
    mcpToken: input.newToken || (enabled && !disk.mcpToken) ? newToken() : disk.mcpToken,
  }
  const saved = await storage.saveSettings(next, disk)
  const status = await configure(saved)
  return { enabled: saved.mcpEnabled, port: saved.mcpPort, token: saved.mcpToken, status }
}

import { beforeEach, describe, expect, it, vi } from 'vitest'

// The window's end of the bridge, against a fake native layer: a request event
// goes in, exactly one `mcp_respond` comes out. The real event round trip —
// Rust `emit_to` → this listener → Rust `mcp_respond` — only exists in the
// desktop app; it cannot be covered here and was run by hand (see "Live runs"
// in .ai/architecture.md → The MCP server). Two of the three bugs that run
// found sit exactly in the part this fake replaces.

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  handler: null as null | ((event: { payload: unknown }) => void),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke, isTauri: () => true }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    listen: vi.fn(async (_name: string, handler: (event: { payload: unknown }) => void) => {
      native.handler = handler
      return () => {}
    }),
  }),
}))
vi.mock('#/lib/rom/api.ts', () => ({
  applyMcpSettings: vi.fn(async () => ({ running: true, port: 4337, error: '' })),
  getActiveProjectDir: vi.fn(async () => ''),
  fetchAppVersion: vi.fn(async () => '1.0.0'),
  fetchSettings: vi.fn(async () => ({ mcpToken: 't', mcpEnabled: true, mcpPort: 4337 })),
  fetchRecents: vi.fn(async () => []),
}))

const { startMcpBridge } = await import('./bridge.ts')

const router = { invalidate: vi.fn(async () => {}), navigate: vi.fn(async () => {}) }

/** Deliver one request and wait for its answer. */
async function request(payload: unknown): Promise<{ id: number; ok: boolean; payload: any }> {
  native.handler?.({ payload })
  await vi.waitFor(() =>
    expect(native.invoke.mock.calls.some(([cmd]) => cmd === 'mcp_respond')).toBe(true),
  )
  return native.invoke.mock.calls.find(([cmd]) => cmd === 'mcp_respond')?.[1]
}

beforeEach(async () => {
  native.invoke.mockReset()
  native.handler = null
  await startMcpBridge(router)
  native.invoke.mockClear()
})

describe('startMcpBridge', () => {
  it('announces the window only after its listener is attached', async () => {
    native.invoke.mockReset()
    native.handler = null
    native.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'mcp_bridge_ready') expect(native.handler).not.toBeNull()
    })
    await startMcpBridge(router)
    expect(native.invoke).toHaveBeenCalledWith('mcp_bridge_ready')
  })

  it('answers tools/list with the tool table', async () => {
    const answer = await request({ id: 7, kind: 'list', params: {} })
    expect(answer).toMatchObject({ id: 7, ok: true })
    expect(answer.payload.tools.map((t: { name: string }) => t.name)).toContain('get_rom_frames')
  })

  it('answers tools/call with the tool result', async () => {
    const answer = await request({
      id: 8,
      kind: 'call',
      params: { name: 'studio_info', arguments: {} },
    })
    expect(answer).toMatchObject({ id: 8, ok: true })
    expect(JSON.parse(answer.payload.content[0].text).version).toBe('1.0.0')
  })

  it('answers an unknown tool as a protocol error', async () => {
    const answer = await request({ id: 9, kind: 'call', params: { name: 'nope' } })
    expect(answer).toMatchObject({ id: 9, ok: false, payload: { message: 'unknown tool: nope' } })
  })

  it('ignores a malformed event instead of answering it', async () => {
    native.handler?.({ payload: { nonsense: true } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(native.invoke).not.toHaveBeenCalled()
  })
})

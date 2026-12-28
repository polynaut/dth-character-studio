// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpServerState } from '#/lib/rom/api.ts'

const api = vi.hoisted(() => ({ fetchMcpServerState: vi.fn(), configureMcpServer: vi.fn() }))
vi.mock('#/lib/rom/api.ts', () => api)
vi.mock('#/lib/use-confirm.tsx', () => ({ useConfirm: () => vi.fn(async () => true) }))

import { MCP_CLIENTS, McpSection, mcpClientSetup } from './mcp-section.tsx'

const off: McpServerState = {
  enabled: false,
  port: 4337,
  token: '',
  status: { running: false, port: 0, error: '' },
}
const on: McpServerState = {
  enabled: true,
  port: 4337,
  token: 'tok123',
  status: { running: true, port: 4337, error: '' },
}

beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

describe('McpSection', () => {
  it('shows only the switch while the server is off', async () => {
    api.fetchMcpServerState.mockResolvedValue(off)
    render(<McpSection />)
    const toggle = await screen.findByRole('switch', { name: 'MCP server' })
    await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false))
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('Connect an agent')).toBeNull()
  })

  it('switching it on applies at once and shows the client command with the token', async () => {
    api.fetchMcpServerState.mockResolvedValue(off)
    api.configureMcpServer.mockResolvedValue(on)
    render(<McpSection />)
    const toggle = await screen.findByRole('switch', { name: 'MCP server' })
    await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false))
    fireEvent.click(toggle)
    await screen.findByText('Connect an agent')
    expect(api.configureMcpServer).toHaveBeenCalledWith({ data: { enabled: true } })
    expect(screen.getByText(/Running on this computer, port 4337/)).toBeTruthy()
    expect(screen.getByText(mcpClientSetup('claude', 4337, 'tok123'))).toBeTruthy()
  })

  it.each(MCP_CLIENTS)('offers $label its own setup text', async (client) => {
    api.fetchMcpServerState.mockResolvedValue(on)
    render(<McpSection />)
    fireEvent.mouseDown(await screen.findByRole('tab', { name: client.label }), { button: 0 })
    const shown = await screen.findByText(
      (_, node) => node?.tagName === 'CODE' && node.textContent === client.setup(4337, 'tok123'),
    )
    expect(shown).toBeTruthy()
    expect(screen.getByRole('button', { name: client.copyLabel })).toBeTruthy()
  })

  it('says why when the server is on but not running', async () => {
    api.fetchMcpServerState.mockResolvedValue({
      ...on,
      status: { running: false, port: 0, error: 'could not listen on 127.0.0.1:4337' },
    })
    render(<McpSection />)
    expect(await screen.findByText(/Not running — could not listen on 127.0.0.1:4337/)).toBeTruthy()
  })

  it('rejects a port outside the range without restarting anything', async () => {
    api.fetchMcpServerState.mockResolvedValue(on)
    render(<McpSection />)
    const port = await screen.findByLabelText<HTMLInputElement>('Port')
    fireEvent.change(port, { target: { value: '80' } })
    fireEvent.blur(port)
    expect(api.configureMcpServer).not.toHaveBeenCalled()
    expect(port.value).toBe('4337')
  })

  it('commits a changed port on blur', async () => {
    api.fetchMcpServerState.mockResolvedValue(on)
    api.configureMcpServer.mockResolvedValue({ ...on, port: 5000 })
    render(<McpSection />)
    const port = await screen.findByLabelText('Port')
    fireEvent.change(port, { target: { value: '5000' } })
    fireEvent.blur(port)
    await waitFor(() =>
      expect(api.configureMcpServer).toHaveBeenCalledWith({ data: { port: 5000 } }),
    )
  })
})

describe('mcpClientSetup', () => {
  it('is the Claude Code add command for a loopback HTTP server', () => {
    expect(mcpClientSetup('claude', 4337, 'abc')).toBe(
      'claude mcp add --transport http dth-studio http://127.0.0.1:4337/mcp --header "Authorization: Bearer abc"',
    )
  })

  it('is the Codex configuration entry, with the token as a fixed header', () => {
    expect(mcpClientSetup('codex', 4337, 'abc')).toBe(
      '[mcp_servers.dth-studio]\nurl = "http://127.0.0.1:4337/mcp"\nhttp_headers = { Authorization = "Bearer abc" }',
    )
  })

  it('is the Grok add command', () => {
    expect(mcpClientSetup('grok', 4337, 'abc')).toBe(
      'grok mcp add --transport http dth-studio http://127.0.0.1:4337/mcp --header "Authorization: Bearer abc"',
    )
  })
})

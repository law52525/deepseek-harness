import { describe, expect, it } from 'vitest'
import { SessionFormatEventCollector } from '@deepseek-ai/dsh-session-format'
import type { SessionFormatArtifact, SessionFormatEvent, SessionFormatHeader, SessionFormatJsonObject } from '@deepseek-ai/dsh-session-format'
import { INVALID_TOOL_CALL_NAME } from '@deepseek-ai/dsh-session-format-v0-to-v1'
import { restoreReleasedV3Artifact, sessionFormatV2ToV3 } from '../src/index.ts'

const header: SessionFormatHeader = { version: 2, id: 'vacant-v2', createdAt: 1, isSeeded: false, delegationDepth: 0 }
const model = { kind: 'model', provider: 'mock', model: 'mock' }
const text = { type: 'text', text: 'input' }
const user = { id: 'user', role: 'user', source: { kind: 'user' }, content: [text] }
const toolCall = (name: string) => ({ type: 'tool-call', id: 'call', name, arguments: '{}' })
const event = (type: string, data: SessionFormatJsonObject, surface = false): SessionFormatEvent =>
  ({ type, seq: 0, time: 1, data, ...(surface ? { surfaceOp: 'append' } : {}) })
const opening = [event('turn/start', { turn: 1 }), event('step/start', { turn: 1, step: 1 }), event('user/message', user, true)]
const closing = [event('step/end', { turn: 1, step: 1 }), event('turn/end', { turn: 1, reason: { kind: 'completed' } })]

function migrate(rows: readonly SessionFormatEvent[]): SessionFormatArtifact {
  const targetHeader = sessionFormatV2ToV3.migrateHeader(header)
  const stage = sessionFormatV2ToV3.createStage({ sourceHeader: header, targetHeader, sourceInheritedEventCount: 0, sourceKind: 'decoded' })
  const collector = new SessionFormatEventCollector()
  for (const [seq, row] of rows.entries()) stage.transformEvent({ ...row, seq }, collector)
  return { header: targetHeader, inheritedEventCount: stage.finish(collector), events: collector.values }
}

function namesForCall(artifact: SessionFormatArtifact, callId: string): string[] {
  const names: string[] = []
  const take = (id: unknown, name: unknown) => {
    if (id === callId && typeof name === 'string') names.push(name)
  }
  for (const event of artifact.events) {
    const data = event.data as SessionFormatJsonObject
    if (event.type === 'tool/call') take(data['callId'], data['name'])
    const message = data['message'] as { content?: unknown[] } | undefined
    if (Array.isArray(message?.content)) {
      for (const block of message.content) {
        const item = block as { type?: string; id?: string; name?: string }
        if (item.type === 'tool-call') take(item.id, item.name)
      }
    }
    if (!Array.isArray(data['stream'])) continue
    for (const record of data['stream'] as Array<SessionFormatJsonObject>) {
      if (record['type'] === 'tool-call-chunks') take(record['id'], record['name'])
      const chunk = record['chunk'] as SessionFormatJsonObject | undefined
      if (chunk?.['type'] === 'tool-call-delta') take(chunk['id'], chunk['name'])
      if (chunk?.['type'] === 'block-end') {
        const block = chunk['block'] as { type?: string; id?: string; name?: string } | undefined
        if (block?.type === 'tool-call') take(block.id, block.name)
      }
    }
  }
  return names
}

function settled(name: string): SessionFormatEvent[] {
  const stream = [
    { type: 'tool-call-chunks', time0: 3, index: 0, dt: [1], id: 'call', name, args: ['{', '}'] },
    { type: 'chunk', time: 5, chunk: { type: 'block-end', index: 0, block: toolCall(name) } },
  ]
  return [
    event('assistant/message', {
      turn: 1, step: 1, stream,
      message: { id: 'assistant', role: 'assistant', source: model, content: [toolCall(name)] },
    }, true),
    event('tool/call', { turn: 1, step: 1, callId: 'call', name, arguments: '{}' }),
    event('tool/result', {
      turn: 1, step: 1,
      message: {
        id: 'result', role: 'user', source: { kind: 'tool', callId: 'call' },
        content: [{ type: 'tool-result', toolCallId: 'call', content: [{ type: 'text', text: 'err' }], isError: true }],
      },
    }, true),
  ] as SessionFormatEvent[]
}

describe('sessionFormatV2ToV3 vacant tool names', () => {
  it('rewrites blank historical tool names in a v2 session to invalid_tool_call everywhere for the call', () => {
    const output = migrate([...opening, ...settled(''), ...closing])
    expect(restoreReleasedV3Artifact(output, new Set())).toBe(output)
    const names = namesForCall(output, 'call')
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(name => name === INVALID_TOOL_CALL_NAME)).toBe(true)
    const result = output.events.find(row => row.type === 'tool/result')
    expect((result?.data as { message: { source: { callId: string } } }).message.source.callId).toBe('call')
  })

  it('rewrites a non-blank stream name when the settlement is vacant', () => {
    const output = migrate([...opening, ...settledStreamMismatch(), ...closing])
    const names = namesForCall(output, 'call')
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(name => name === INVALID_TOOL_CALL_NAME)).toBe(true)
    expect(names.some(name => name === 'skill')).toBe(false)
  })

  it('keeps a settled legal tool name unchanged', () => {
    const output = migrate([...opening, ...settled('read'), ...closing])
    const names = namesForCall(output, 'call')
    expect(names.length).toBeGreaterThan(0)
    expect(names.every(name => name === 'read')).toBe(true)
  })

  it('rewrites a vacant block-end name inside an assistant/attempt stream', () => {
    const output = migrate([...opening, event('assistant/attempt', {
      turn: 1, step: 1,
      stream: [{ type: 'chunk', time: 5, chunk: { type: 'block-end', index: 0, block: toolCall('  ') } }],
    }), ...closing])
    expect(restoreReleasedV3Artifact(output, new Set())).toBe(output)
    const attempt = output.events.find(row => row.type === 'assistant/attempt')
    const block = ((attempt?.data as { stream: Array<{ chunk?: { block?: { name?: string } } }> }).stream[0]?.chunk?.block)
    expect(block?.name).toBe(INVALID_TOOL_CALL_NAME)
  })
})

function settledStreamMismatch(): SessionFormatEvent[] {
  const stream = [
    { type: 'tool-call-chunks', time0: 3, index: 0, dt: [1], id: 'call', name: 'skill', args: ['{', '}'] },
    { type: 'chunk', time: 5, chunk: { type: 'block-end', index: 0, block: toolCall('') } },
  ]
  return [
    event('assistant/message', {
      turn: 1, step: 1, stream,
      message: { id: 'assistant', role: 'assistant', source: model, content: [toolCall('')] },
    }, true),
    event('tool/call', { turn: 1, step: 1, callId: 'call', name: '', arguments: '{}' }),
    event('tool/result', {
      turn: 1, step: 1,
      message: {
        id: 'result', role: 'user', source: { kind: 'tool', callId: 'call' },
        content: [{ type: 'tool-result', toolCallId: 'call', content: [{ type: 'text', text: 'err' }], isError: true }],
      },
    }, true),
  ]
}

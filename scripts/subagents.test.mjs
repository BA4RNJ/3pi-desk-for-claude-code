import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeSubagents,
  countSubagents,
  subagentCounts
} from '../src/renderer/src/lib/subagents.ts'

function taskTool(id, description, extra = {}) {
  return {
    kind: 'tool',
    id,
    name: 'Task',
    input: {
      description,
      prompt: `Goal: ${description}`,
      subagent_type: 'Explore',
      ...extra
    },
    inputJson: '',
    status: 'running'
  }
}

function assistant(id, ts, blocks, parentToolUseId = null) {
  return {
    id,
    role: 'assistant',
    blocks,
    streaming: false,
    ts,
    parentToolUseId
  }
}

test('joins Task tool calls with task events by tool_use_id', () => {
  const tab = {
    messages: [
      assistant('msg-1', 1_000, [taskTool('tool-1', 'Explore auth')]),
      assistant(
        'msg-2',
        2_000,
        [
          { kind: 'text', text: 'Reading auth files' },
          {
            kind: 'tool',
            id: 'grep-1',
            name: 'Grep',
            input: { pattern: 'refresh_token' },
            inputJson: '',
            status: 'running'
          }
        ],
        'tool-1'
      )
    ],
    tasks: [
      {
        id: 'task-1',
        toolUseId: 'tool-1',
        description: 'Explore auth',
        status: 'running',
        lastToolName: 'Grep',
        toolUses: 4,
        spawnDepth: 1,
        updatedAt: 2_100
      }
    ]
  }

  const runs = analyzeSubagents(tab)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].taskId, 'task-1')
  assert.equal(runs[0].status, 'running')
  assert.equal(runs[0].subagentType, 'Explore')
  assert.equal(runs[0].lastText, 'Reading auth files')
  assert.equal(runs[0].currentTool?.name, 'Grep')
  assert.equal(runs[0].toolCallCount, 4)
  assert.equal(runs[0].depth, 0)
  assert.deepEqual(subagentCounts(runs), {
    total: 1,
    running: 1,
    pending: 0,
    completed: 0,
    failed: 0
  })

  tab.tasks[0] = {
    ...tab.tasks[0],
    status: 'completed',
    summary: 'Found the expired-token path.',
    updatedAt: 5_000
  }
  const finished = analyzeSubagents(tab)
  assert.equal(finished[0].status, 'completed')
  assert.equal(finished[0].summary, 'Found the expired-token path.')
  assert.equal(countSubagents(tab).running, 0)
})

test('keeps background task events that have no chat tool card', () => {
  const tab = {
    messages: [],
    tasks: [
      {
        id: 'bg-1',
        description: 'Run the slow regression suite',
        status: 'running',
        isBackgrounded: true,
        lastToolName: 'Bash',
        toolUses: 7,
        spawnDepth: 2,
        durationMs: 5_000,
        updatedAt: 10_000
      }
    ]
  }

  const runs = analyzeSubagents(tab)
  assert.equal(runs.length, 1)
  assert.equal(runs[0].background, true)
  assert.equal(runs[0].depth, 1)
  assert.equal(runs[0].startedAt, 5_000)
  assert.equal(runs[0].toolCallCount, 7)
  assert.equal(runs[0].currentTool?.name, 'Bash')
  assert.equal(countSubagents(tab).total, 1)
})

test('keeps a backgrounded subagent running after its tool call returns', () => {
  const tool = taskTool('tool-bg', 'Long analysis', { run_in_background: true })
  tool.status = 'done'
  const tab = {
    messages: [assistant('msg-1', 1_000, [tool])],
    tasks: [
      {
        id: 'task-bg',
        toolUseId: 'tool-bg',
        description: 'Long analysis',
        status: 'running',
        isBackgrounded: true,
        lastToolName: 'Bash',
        updatedAt: 2_000
      }
    ]
  }

  const runs = analyzeSubagents(tab)
  assert.equal(runs[0].status, 'running')
  assert.equal(runs[0].background, true)
  assert.equal(runs[0].currentTool?.name, 'Bash')
})

test('detects nested subagents from the parent tool-use chain', () => {
  const tab = {
    messages: [
      assistant('msg-1', 1_000, [taskTool('tool-a', 'Parent agent')]),
      assistant(
        'msg-2',
        2_000,
        [taskTool('tool-b', 'Nested agent')],
        'tool-a'
      ),
      assistant(
        'msg-3',
        3_000,
        [{ kind: 'text', text: 'Nested work done' }],
        'tool-b'
      )
    ],
    tasks: []
  }

  const runs = analyzeSubagents(tab)
  assert.equal(runs.length, 2)
  const nested = runs.find((run) => run.id === 'tool-b')
  assert.equal(nested?.depth, 1)
  assert.equal(nested?.lastText, 'Nested work done')
  const parent = runs.find((run) => run.id === 'tool-a')
  assert.equal(parent?.toolCallCount, 1)
  assert.equal(parent?.depth, 0)
})

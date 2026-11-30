import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeToolSchemas, providerSafeSchema } from '../lib/index.js'

// The computer-use tool as Gemini refused it: a discriminated union whose argument is a
// recursive "any JSON value" definition, referenced from a required field.
const recursive = {
  anyOf: [
    { type: 'object', properties: { method: { type: 'string', const: 'listApps' } }, required: ['method'] },
    {
      type: 'object',
      properties: {
        method: { type: 'string', const: 'performAction' },
        params: { type: 'object', properties: { argument: { $ref: '#/$defs/__schema0' } }, required: ['argument'] },
      },
      required: ['method', 'params'],
    },
  ],
  $defs: {
    __schema0: {
      anyOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'null' },
        { type: 'array', items: { $ref: '#/$defs/__schema0' } },
        { type: 'object', additionalProperties: { $ref: '#/$defs/__schema0' } },
      ],
    },
  },
}

type Node = Record<string, any>

test('a recursive definition is inlined and its cycle becomes any value, with no ref left', () => {
  const safe = providerSafeSchema(recursive) as Node
  const text = JSON.stringify(safe)
  assert.equal(text.includes('$ref'), false, 'no ref survives')
  assert.equal(text.includes('$defs'), false, 'and no definitions block')
  const argument = (safe.anyOf as Node[])[1]!.properties.params.properties.argument as Node
  assert.deepEqual(argument.anyOf[4], { type: 'array', items: {} }, 'the loop closes on any value')
  assert.deepEqual(argument.anyOf[5], { type: 'object', additionalProperties: {} })
  assert.equal((safe.anyOf as unknown[]).length, 2, 'both methods stay offered')
  assert.deepEqual((safe.anyOf as Node[])[1]!.properties.method.enum, ['performAction'], 'const becomes an enum')
  // The declaration handed in is never changed.
  assert.deepEqual((recursive.anyOf[1] as Node).properties.params.properties.argument, { $ref: '#/$defs/__schema0' })
})

test('a declaration with nothing to rewrite is left alone', () => {
  const tool = { name: 'plain', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }
  assert.equal(normalizeToolSchemas([tool]), undefined)
})

test('only the declarations that need it are rewritten, and the rest keep their identity', () => {
  const plain = { name: 'plain', parameters: { type: 'object', properties: { text: { type: 'string' } } } }
  const cua = { name: 'cua_desktop', parameters: recursive }
  const normalized = normalizeToolSchemas([plain, cua])
  assert.ok(normalized !== undefined)
  assert.equal(normalized!.changed, true)
  assert.equal(normalized!.tools[0], plain, 'the clean declaration is reused as is')
  assert.notEqual(normalized!.tools[1], cua)
  assert.equal(JSON.stringify(normalized!.tools[1]!.parameters).includes('$ref'), false)
})

test('an unresolvable ref becomes any value rather than a dangling pointer', () => {
  const safe = providerSafeSchema({ type: 'object', properties: { x: { $ref: '#/$defs/missing' } } }) as Node
  assert.deepEqual(safe.properties.x, {})
})

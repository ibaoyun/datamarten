import { describe, expect, it } from 'vitest'
import { evaluate } from '../src/flow_if_executor.ts'

describe('flow.if comparisons', () => {
  it('compares values and emptiness', () => {
    expect(evaluate('equals', 2, '2')).toBe(true)
    expect(evaluate('equals', 'a', 'A')).toBe(true)
    expect(evaluate('notEquals', 'a', 'A')).toBe(false)
    expect(evaluate('greaterThan', 10, 2)).toBe(true)
    expect(evaluate('isEmpty', [])).toBe(true)
    expect(evaluate('isEmpty', '')).toBe(true)
    expect(evaluate('isNotEmpty', [1])).toBe(true)
  })

  it('compares strings case-insensitively and collections', () => {
    expect(evaluate('contains', 'Hello World', 'WORLD')).toBe(true)
    expect(evaluate('contains', 'Hello World', 'xyz')).toBe(false)
    expect(evaluate('startsWith', 'Hello', 'HE')).toBe(true)
    expect(evaluate('endsWith', 'Hello', 'LO')).toBe(true)
    expect(evaluate('in', 'B', ['a', 'b'])).toBe(true)
    expect(evaluate('notIn', 'C', ['a', 'b'])).toBe(true)
  })

  it('compares array lengths and object emptiness', () => {
    expect(evaluate('lengthEquals', [1, 2], 2)).toBe(true)
    expect(evaluate('lengthGreaterThan', [1, 2], 1)).toBe(true)
    expect(evaluate('lengthLessThanOrEqual', [1], 1)).toBe(true)
    expect(evaluate('isEmpty', {})).toBe(true)
    expect(evaluate('isNotEmpty', { a: 1 })).toBe(true)
  })
})

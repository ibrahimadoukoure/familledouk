import { describe, expect, it } from 'vitest'
import { newer } from '../../src/services/update'

describe('Nouvelle version', () => {
  it('compare les numéros, pas le texte', () => {
    expect(newer('4.10.0', '4.9.0')).toBe(true)
    expect(newer('5.0', '4.9.0')).toBe(true)
    expect(newer('4.9.1', '4.9.0')).toBe(true)
  })
  it('ignore la même version, une plus ancienne et un numéro illisible', () => {
    for (const v of ['4.9.0', '4.9', '4.8.0', '', 'v5', null, 5, '<html>']) expect(newer(v, '4.9.0')).toBe(false)
  })
})

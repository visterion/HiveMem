import { describe, expect, it } from 'vitest'

const sources = import.meta.glob('../../src/**/*.{ts,vue}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('build variables', () => {
  // The object as a whole puts every VITE_ value of a local .env file, tokens included, into the build.
  it('are read one by one, never as a whole object', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    const whole = Object.entries(sources)
      .filter(([, text]) => /import\.meta\.env(?!\.[A-Z])/.test(text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')))
      .map(([file]) => file)
    expect(whole).toEqual([])
  })
})

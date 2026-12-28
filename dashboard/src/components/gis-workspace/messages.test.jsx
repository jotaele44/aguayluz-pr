import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MESSAGES, namesText, pageLanguage, reasonText, t, useWorkspaceMessages } from './messages.js'
import { REASONS } from './state/persistence.js'

const page = document.documentElement
beforeEach(() => page.setAttribute('lang', 'en'))
afterEach(cleanup)

const languages = Object.keys(MESSAGES)
const keys = Object.keys(MESSAGES.en)
const textsOf = (entry) => (typeof entry === 'string' ? [entry] : Object.values(entry))
const blanks = (text) => (text.match(/\{\w+\}/g) ?? []).sort()

describe('the texts', () => {
  it('exist in both languages for every key', () => {
    expect(languages).toEqual(['en', 'es-PR'])
    for (const lang of languages) {
      expect(Object.keys(MESSAGES[lang])).toEqual(keys)
      for (const key of keys) {
        for (const text of textsOf(MESSAGES[lang][key])) {
          expect(typeof text, `${lang} ${key}`).toBe('string')
          expect(text, `${lang} ${key}`).toBe(text.trim())
          expect(text, `${lang} ${key}`).not.toBe('')
        }
      }
    }
  })

  it('ask for the same values and have the same forms in both languages', () => {
    for (const key of keys) {
      const [english, spanish] = languages.map((lang) => MESSAGES[lang][key])
      expect(typeof spanish, key).toBe(typeof english)
      if (typeof english === 'object') expect([Object.keys(english), Object.keys(spanish)], key).toEqual(Array(2).fill(['one', 'other']))
      textsOf(english).forEach((text, form) => expect(blanks(textsOf(spanish)[form]), key).toEqual(blanks(text)))
    }
  })

  it('are translated, except for words that are the same in both', () => {
    const same = keys.filter((key) => JSON.stringify(MESSAGES.en[key]) === JSON.stringify(MESSAGES['es-PR'][key]))
    expect(same).toEqual([
      'layer.municipios', 'layer.barrios', 'field.municipalities', 'field.municipality', 'field.municipio', 'basemap.osm', 'panel.inspector',
    ])
  })
})

describe('names from a link', () => {
  it('are shown whole when there are few, and never fill the page', () => {
    expect(namesText(['flights'])).toBe('flights')
    expect(namesText(['basemap=bing', 'flights', 'ships'])).toBe('basemap=bing, flights, ships')
    expect(namesText(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c, …')
    expect(namesText(Array(500).fill('word_'.repeat(500))).length).toBeLessThan(140)
  })
})
describe('t', () => {
  it('fills in values, with numbers written the way of the language', () => {
    expect(t('count.placed', { placed: 1234, total: 15930 })).toBe('1,234 of 15,930 on the map')
    expect(t('count.placed', { placed: 1234, total: 15930 }, 'es-PR')).toBe('1,234 de 15,930 en el mapa')
    expect(t('placement.stand_in_municipio', { municipio: 'Mayagüez' })).toBe('Approximate: municipio Mayagüez')
  })

  it('follows the number, up to the millions, where Spanish has a form of its own', () => {
    expect([0, 1, 2].map((count) => t('count.records', { count }))).toEqual(['0 records', '1 record', '2 records'])
    expect([0, 1, 2, 1_000_000].map((count) => t('count.records', { count }, 'es-PR')))
      .toEqual(['0 registros', '1 registro', '2 registros', '1,000,000 registros'])
  })

  it('shows what is missing instead of hiding it', () => {
    expect(t('no.such.key')).toBe('no.such.key')
    expect(t('constructor')).toBe('constructor')
    expect(t('map.unavailable')).toBe('Map unavailable: {reason}')
    expect(t('map.unavailable', { reason: null })).toBe('Map unavailable: {reason}')
    expect(t('map.unavailable', { reason: 0 })).toBe('Map unavailable: 0')
  })

  it('does not read a value as a pattern', () => {
    expect(t('map.unavailable', { reason: '$& {reason}' })).toBe('Map unavailable: $& {reason}')
  })
})

describe('reasons', () => {
  it('have words for every code of the layer runtime', () => {
    expect(['network', 'http_503', 'not_drawn'].map((code) => reasonText(code))).toEqual([
      'The source did not answer.', 'The source answered with error 503.', 'The map could not draw this layer.',
    ])
    expect(reasonText('http_503', 'es-PR')).toBe('La fuente respondió con el error 503.')
  })

  it('that are sentences of the server stay as they are', () => {
    expect(reasonText('This server has no reader for this data.', 'es-PR')).toBe('This server has no reader for this data.')
  })

  it('have words for every way in which the arrangement is not kept', () => {
    const told = keys.filter((key) => key.startsWith('saving.')).map((key) => key.slice('saving.'.length))
    expect(told.sort()).toEqual(['file', 'browser', ...REASONS].sort())
  })
})

describe('the language', () => {
  it.each([['', 'en'], ['en', 'en'], ['en-US', 'en'], ['fr', 'en'], ['es', 'es-PR'], ['es-PR', 'es-PR'], ['ES-mx', 'es-PR']])(
    'of a page in "%s" is %s',
    (lang, spoken) => {
      page.setAttribute('lang', lang)
      expect(pageLanguage()).toBe(spoken)
      expect(t('panel.layers')).toBe(spoken === 'en' ? 'Layers' : 'Capas')
    },
  )

  it('changes on the screen when the page changes it', async () => {
    const seen = []
    function Title() {
      const messages = useWorkspaceMessages()
      seen.push(messages.t)
      return <h1 lang={messages.lang}>{messages.t('panel.layers')}</h1>
    }
    const { rerender } = render(<Title />)
    expect(screen.getByRole('heading').textContent).toBe('Layers')
    rerender(<Title />)
    expect(seen[1]).toBe(seen[0]) // the same function, so that nothing below draws again for no reason
    await act(async () => page.setAttribute('lang', 'es-PR'))
    expect(screen.getByRole('heading').textContent).toBe('Capas')
    expect(screen.getByRole('heading').lang).toBe('es-PR')
  })
})

describe('the code of the workspace', () => {
  it('asks only for texts that exist', () => {
    const folder = resolve(process.cwd(), 'src/components/gis-workspace')
    const files = readdirSync(folder, { recursive: true }).filter((name) => /\.jsx?$/.test(name) && !/\.test\./.test(name))
    const asked = files.flatMap((name) => (
      [...readFileSync(resolve(folder, name), 'utf8').matchAll(/\bt\(\s*'([^']+)'/g)].map((match) => `${name}: ${match[1]}`)
    ))
    expect(files).toContain('messages.js')
    expect(asked.filter((entry) => !keys.includes(entry.split(': ')[1]))).toEqual([])
  })
})

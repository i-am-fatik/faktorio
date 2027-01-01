import Papa from 'papaparse'
import { expect, it } from 'vitest'
import { readCsvRow, toCsv } from './csv'

type Exported = { id: string; name: string; city?: string }

const exportNames = (...names: string[]) =>
  toCsv(names.map((name, index) => ({ id: `contact${index}`, name })))
const importRows = (csv: string) =>
  Papa.parse<Exported>(csv, { header: true }).data.map(readCsvRow)
const writtenName = (name: string) =>
  Papa.parse<Exported>(exportNames(name), { header: true }).data[0].name
const cellsSplitAtSemicolons = (csv: string) =>
  Papa.parse<string[]>(csv, { delimiter: ';' }).data.flat()
const isFormula = (cell: string) =>
  /^[\t\r\n]*[=+\-@]/.test(cell) && !/^[+-][\d .,]*$/.test(cell)

it.each([
  ['=1+1', "'=1+1"],
  ['+SUM(A1)', "'+SUM(A1)"],
  ['-1+2', "'-1+2"],
  ['@SUM(A1)', "'@SUM(A1)"],
  ['\t=1+1', "'\t'=1+1"],
  ['\r=1+1', "'\r'=1+1"],
  ["'=1+1", "''=1+1"]
])('marks %j as text', (name, written) => {
  expect(writtenName(name)).toBe(written)
})

it.each(['+420 123 456 789', '-500', '-500.50', 'Novák & syn', "'t Hooft"])(
  'leaves %j as it is',
  (name) => {
    expect(writtenName(name)).toBe(name)
  }
)

it('writes numbers without a mark, and the values of a list with one', () => {
  const invoice = { id: 'invoice', total: -500.5, tags: ['=1+1', 'nájem'] }
  expect(toCsv([invoice])).toBe(`id,total,tags\r\ninvoice,-500.5,"'=1+1,nájem"`)
})

it.each([
  ['Firma;=1+1', 'Praha'],
  ['Firma;"=1+1"', 'Praha'],
  ['Firma;-1', '2+3;x']
])('holds no formula when %j is split at semicolons', (name, city) => {
  const contact: Exported = { id: 'contact', name, city }
  const cells = cellsSplitAtSemicolons(toCsv([contact]))
  expect(cells.length).toBeGreaterThan(2)
  expect(cells.filter((cell) => /^[=+\-@]/.test(cell))).toEqual([])
})

it('puts the id in the first column', () => {
  const contact = { name: 'Novák', id: 'contact' }
  expect(toCsv([contact])).toBe('id,name\r\ncontact,Novák')
})

it('gives exported contacts back with the same names', () => {
  const names = [
    '=1+1',
    "'=1+1",
    'Firma;=1+1',
    'Firma;-1',
    'Firma;"=1+1"',
    'Novák'
  ]
  expect(importRows(exportNames(...names)).map(({ name }) => name)).toEqual(
    names
  )
})

it("keeps the user's own apostrophe", () => {
  expect(importRows("name\n't Hooft")).toEqual([{ name: "'t Hooft" }])
})

it('gives invented values back and lets no formula through', () => {
  const alphabet = [...`=+-@;,"' \t\r\n1a.`]
  let seed = 20270101
  const random = (limit: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % limit
  }
  const invent = () =>
    Array.from(
      { length: random(9) },
      () => alphabet[random(alphabet.length)]
    ).join('')
  const rows = Array.from({ length: 20_000 }, (_, index) => ({
    id: `contact${index}`,
    name: invent(),
    city: invent()
  }))
  const csv = toCsv(rows)
  expect(importRows(csv)).toEqual(rows)
  expect(cellsSplitAtSemicolons(csv).filter(isFormula)).toEqual([])
})

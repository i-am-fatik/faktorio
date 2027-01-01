import { mapValues } from 'lodash-es'
import Papa from 'papaparse'

const numberOrPhone = /^[+-][\d .,]*$/
const formulaStarts = /(?<=^|[;\t\r\n])(?=['"]*[=+\-@\t\r])/g
const markedStarts = /(?<=^|[;\t\r\n])'(?=['"]*[=+\-@\t\r])/g

const markFormulas = (text: string) =>
  numberOrPhone.test(text) ? text : text.replace(formulaStarts, "'")
const unmarkFormulas = (text: string) =>
  numberOrPhone.test(text) ? text : text.replace(markedStarts, '')

const withIdFirst = ({ id, ...row }: { id: string }) => ({ id, ...row })

export const toCsv = (rows: { id: string }[]) =>
  Papa.unparse(
    rows.map((row) =>
      mapValues(withIdFirst(row), (value: unknown) =>
        typeof value === 'string' || Array.isArray(value)
          ? markFormulas(String(value))
          : value
      )
    )
  )

export const readCsvRow = (row: Record<string, unknown>) =>
  mapValues(row, (value) =>
    typeof value === 'string' ? unmarkFormulas(value) : value
  ) as Record<string, string>

import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ButtonLink } from '@/components/ui/link'
import { Textarea } from '@/components/ui/textarea'
import { addSharedDatabase } from '@/lib/local-db/localDatabases'
import { findNameProblem } from '@/lib/local-db/localUser'
import { defaultRelay } from '@/lib/local-db/sync'
import { useNewDatabaseName } from '@/lib/local-db/useDatabaseNames'
import { ServerChoice } from './ServerChoice'
import { SetupScreen } from './SetupScreen'
import { useStoreAndOpen } from './useStoreAndOpen'

const emptyEntry = { phrase: '', relay: defaultRelay }
let entryToCorrect = emptyEntry

export const keepEntryToCorrect = (entry: typeof emptyEntry) => {
  entryToCorrect = entry
}

export const RestoreDatabase = () => {
  const [name, setName] = useNewDatabaseName()
  const [phrase, setPhrase] = useState(entryToCorrect.phrase)
  const [password, setPassword] = useState('')
  const [relay, setRelay] = useState(entryToCorrect.relay)
  const { isStoring, problem, setProblem, storeAndOpen } =
    useStoreAndOpen('/start/sync')
  useEffect(() => () => keepEntryToCorrect(emptyEntry), [])

  const restore = async (event: FormEvent) => {
    event.preventDefault()
    const nameProblem = findNameProblem(name.trim())
    if (nameProblem) {
      setProblem(nameProblem)
      return
    }
    const fileName = `${name.trim()}.sqlite`
    await storeAndOpen(fileName, () =>
      addSharedDatabase(fileName, { phrase, password, relay: relay.trim() })
    )
  }

  return (
    <SetupScreen title="Obnovit data z fráze" problem={problem}>
      <p className="text-fg-subtle">
        Stejně přidáte databázi i na další zařízení.
      </p>
      <form onSubmit={restore} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="phrase">Obnovovací fráze</Label>
          <Textarea
            id="phrase"
            value={phrase}
            onChange={(event) => setPhrase(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Heslo k frázi, pokud ho databáze má</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
          />
        </div>
        <ServerChoice address={relay} onChange={setRelay} />
        <div className="space-y-2">
          <Label htmlFor="name">Název v tomto zařízení</Label>
          <Input
            id="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isStoring || !name}>
            {isStoring ? 'Obnovuji...' : 'Obnovit data'}
          </Button>
          {!isStoring && <ButtonLink href="/start">Zpět</ButtonLink>}
        </div>
      </form>
    </SetupScreen>
  )
}

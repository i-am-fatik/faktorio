import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ButtonLink } from '@/components/ui/link'
import { createDatabase } from '@/lib/local-db/localDatabases'
import { findNameProblem, findPasswordProblem } from '@/lib/local-db/localUser'
import { defaultRelay } from '@/lib/local-db/sync'
import { useNewDatabaseName } from '@/lib/local-db/useDatabaseNames'
import { NewPassword } from './NewPassword'
import { ServerChoice } from './ServerChoice'
import { SetupScreen } from './SetupScreen'
import { useStoreAndOpen } from './useStoreAndOpen'

export const NewDatabase = () => {
  const [name, setName] = useNewDatabaseName()
  const [password, setPassword] = useState('')
  const [passwordAgain, setPasswordAgain] = useState('')
  const [relay, setRelay] = useState(defaultRelay)
  const { isStoring, problem, setProblem, storeAndOpen } =
    useStoreAndOpen('/start/phrase')

  const create = async (event: FormEvent) => {
    event.preventDefault()
    const inputProblem =
      findNameProblem(name.trim()) ??
      findPasswordProblem(password, passwordAgain)
    if (inputProblem) {
      setProblem(inputProblem)
      return
    }
    const fileName = `${name.trim()}.sqlite`
    await storeAndOpen(fileName, () =>
      createDatabase(fileName, password, relay.trim())
    )
  }

  return (
    <SetupScreen title="Nová databáze" problem={problem}>
      <form onSubmit={create} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="name">Název databáze</Label>
          <Input
            id="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoComplete="off"
          />
        </div>
        <NewPassword
          password={password}
          passwordAgain={passwordAgain}
          onPasswordChange={setPassword}
          onPasswordAgainChange={setPasswordAgain}
        />
        <ServerChoice address={relay} onChange={setRelay} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isStoring || !name}>
            {isStoring ? 'Vytvářím...' : 'Vytvořit databázi'}
          </Button>
          {!isStoring && <ButtonLink href="/start">Zpět</ButtonLink>}
        </div>
      </form>
    </SetupScreen>
  )
}

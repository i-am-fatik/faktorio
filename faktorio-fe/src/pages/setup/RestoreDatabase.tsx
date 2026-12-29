import { type FormEvent, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ButtonLink } from '@/components/ui/link'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { addDatabaseUnderPhrase } from '@/lib/local-db/localDatabases'
import {
  findNameProblem,
  findPasswordProblem,
  generatePassword,
  shortestPassword
} from '@/lib/local-db/localUser'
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
  const [isNew, setIsNew] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordAgain, setPasswordAgain] = useState('')
  const [isPasswordShown, setIsPasswordShown] = useState(false)
  const [relay, setRelay] = useState(entryToCorrect.relay)
  const { isStoring, problem, setProblem, storeAndOpen } = useStoreAndOpen(
    isNew ? '/start/details' : '/start/sync'
  )
  useEffect(() => () => keepEntryToCorrect(emptyEntry), [])

  const choose = (choice: string) => {
    setIsNew(choice === 'new')
    setPassword('')
    setPasswordAgain('')
    setIsPasswordShown(false)
    setProblem(undefined)
  }

  const generate = () => {
    const generated = generatePassword()
    setPassword(generated)
    setPasswordAgain(generated)
    setIsPasswordShown(true)
    setProblem(undefined)
  }

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(password)
      toast.success('Heslo je ve schránce.')
    } catch {
      toast.error('Heslo se nepodařilo zkopírovat, opište ho.')
    }
  }

  const findNewPasswordProblem = () =>
    password
      ? findPasswordProblem(password, passwordAgain)
      : 'Vlastní databáze potřebuje heslo. Bez něj by ji otevřel každý, kdo má frázi.'

  const restore = async (event: FormEvent) => {
    event.preventDefault()
    const inputProblem =
      findNameProblem(name.trim()) ??
      (isNew ? findNewPasswordProblem() : undefined)
    if (inputProblem) {
      setProblem(inputProblem)
      return
    }
    const fileName = `${name.trim()}.sqlite`
    await storeAndOpen(fileName, () =>
      addDatabaseUnderPhrase(fileName, {
        phrase,
        password,
        relay: relay.trim(),
        isNew
      })
    )
  }

  return (
    <SetupScreen
      title={isNew ? 'Vlastní databáze' : 'Obnovit data z fráze'}
      problem={problem}
    >
      <form onSubmit={restore} noValidate className="space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Co chcete udělat?</legend>
          <RadioGroup value={isNew ? 'new' : 'restore'} onValueChange={choose}>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="restore" id="purpose-restore" />
              <Label htmlFor="purpose-restore">
                Vrátit svá data nebo je přidat na další zařízení
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="new" id="purpose-new" />
              <Label htmlFor="purpose-new">
                Založit vlastní databázi pod společnou frází
              </Label>
            </div>
          </RadioGroup>
        </fieldset>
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
          <Label htmlFor="password">
            {isNew ? 'Vaše heslo' : 'Heslo k frázi, pokud ho databáze má'}
          </Label>
          <Input
            id="password"
            type={isPasswordShown ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={isNew ? 'new-password' : 'off'}
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        {isNew && (
          <div className="space-y-2">
            <Label htmlFor="password-again">Vaše heslo znovu</Label>
            <Input
              id="password-again"
              type={isPasswordShown ? 'text' : 'password'}
              value={passwordAgain}
              onChange={(event) => setPasswordAgain(event.target.value)}
              autoComplete="new-password"
              autoCapitalize="none"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={generate}>
                Vygenerovat heslo
              </Button>
              {isPasswordShown && (
                <Button type="button" variant="outline" onClick={copyPassword}>
                  Zkopírovat heslo
                </Button>
              )}
            </div>
            <p className="text-sm text-fg-subtle">
              Alespoň {shortestPassword} znaků. Uložte si ho, bez něj data nikdo
              neobnoví. Ostatní s frází vaše faktury bez něj neuvidí.
            </p>
          </div>
        )}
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
            {isNew
              ? isStoring
                ? 'Zakládám...'
                : 'Založit databázi'
              : isStoring
                ? 'Obnovuji...'
                : 'Obnovit data'}
          </Button>
          {!isStoring && <ButtonLink href="/start">Zpět</ButtonLink>}
        </div>
      </form>
    </SetupScreen>
  )
}

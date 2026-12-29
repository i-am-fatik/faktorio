import type { RelayUrl } from '@evolu/common'
import { type FormEvent, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'wouter'
import { ServerNames, StayingServers } from '@/components/SharedSettingsNotice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDb } from '@/lib/local-db/DbContext'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { findPasswordLengthProblem } from '@/lib/local-db/localUser'
import { SetupScreen } from './SetupScreen'

type Sync = LocalDatabase['sync']
type SettingsState = ReturnType<Sync['settings']['state']['get']>

const SharedServers = ({ number, shared, isSharedKnown }: SettingsState) => {
  if (shared.length > 0) {
    return (
      <>
        <ServerNames
          label="Ostatní s touto frází používají servery:"
          servers={shared}
        />
        <ServerNames label="Hlavní server:" servers={shared.slice(0, 1)} />
        <p>Nová databáze je převezme. Data dostanou jen zašifrovaná.</p>
      </>
    )
  }
  if (number === null) {
    return (
      <p>
        Společné servery se nepodařilo načíst. Nabídnou se po novém otevření
        aplikace.
      </p>
    )
  }
  return (
    <p>
      {isSharedKnown
        ? 'Pod touto frází tu zatím nikdo servery nesdílí. Databáze použije server, který jste zadali.'
        : 'Hledám servery, které ostatní s touto frází sdílejí. Můžete začít i bez nich, nabídnou se později.'}
    </p>
  )
}

export const StartUnderPhrase = ({
  recoveryPhrase,
  sync,
  isConfirming,
  onConfirmingChange,
  onCorrectEntry
}: Pick<LocalDatabase, 'recoveryPhrase' | 'sync'> & {
  isConfirming: boolean
  onConfirmingChange: (isConfirming: boolean) => void
  onCorrectEntry: () => void
}) => {
  const { error, forgetError } = useDb()
  const [, navigate] = useLocation()
  const [password, setPassword] = useState('')
  const [alsoLeft, setAlsoLeft] = useState<RelayUrl[]>([])
  const [problem, setProblem] = useState<string>()
  const settings = useSyncExternalStore(
    sync.settings.state.subscribe,
    sync.settings.state.get
  )
  const [asked] = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const { offer } = settings

  const startNew = async () => {
    const isSame = await recoveryPhrase.hasSamePassword(password)
    const passwordProblem = isSame
      ? findPasswordLengthProblem(password)
      : 'Heslo se liší od toho, které jste zadali poprvé. Napište ho znovu, nebo opravte údaje.'
    if (passwordProblem) {
      setProblem(passwordProblem)
      return
    }
    if (await sync.startNew(settings.shared, alsoLeft)) {
      navigate('/start/details', { replace: true })
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    forgetError()
    setProblem(undefined)
    onConfirmingChange(true)
    try {
      await startNew()
    } catch (failure) {
      console.error(failure)
      setProblem((failure as Error).message)
    } finally {
      onConfirmingChange(false)
    }
  }

  return (
    <SetupScreen
      title="Pod tímto heslem tu nic není"
      problem={error ?? problem}
    >
      <p>
        Server <span className="font-mono break-all">{asked?.url}</span> pro
        tuto frázi a heslo nemá žádná data. Můžete pod nimi založit novou
        databázi. Pokud tu data máte mít, opravte údaje.
      </p>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div aria-live="polite" className="space-y-1">
          <SharedServers {...settings} />
        </div>
        {offer && (
          <StayingServers
            servers={offer.staying}
            left={alsoLeft}
            onChange={setAlsoLeft}
          />
        )}
        <div className="space-y-2">
          <Label htmlFor="password-again">Heslo znovu</Label>
          <Input
            id="password-again"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
          />
          <p className="text-sm text-fg-subtle">
            Uložte si ho, bez něj data nikdo neobnoví.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isConfirming}>
            {isConfirming ? 'Zakládám...' : 'Založit databázi'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isConfirming}
            onClick={onCorrectEntry}
          >
            Opravit údaje
          </Button>
        </div>
      </form>
    </SetupScreen>
  )
}

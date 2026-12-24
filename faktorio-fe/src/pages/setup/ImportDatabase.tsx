import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ButtonLink } from '@/components/ui/link'
import { importDatabase } from '@/lib/local-db/localDatabases'
import { SetupScreen } from './SetupScreen'
import { useStoreAndOpen } from './useStoreAndOpen'

export const ImportDatabase = () => {
  const [file, setFile] = useState<File>()
  const { isStoring, problem, setProblem, storeAndOpen } =
    useStoreAndOpen('/start/phrase')

  const importFile = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) {
      setProblem('Vyberte soubor .sqlite.')
      return
    }
    await storeAndOpen(file.name, async (user) => {
      try {
        await importDatabase(file, user.id)
      } catch (error) {
        throw new Error(
          `Soubor se nepodařilo importovat: ${(error as Error).message}`
        )
      }
    })
  }

  return (
    <SetupScreen title="Otevřít soubor" problem={problem}>
      <form onSubmit={importFile} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="file">Exportovaná databáze (.sqlite)</Label>
          <Input
            id="file"
            type="file"
            accept=".sqlite"
            onChange={(event) => setFile(event.target.files?.[0])}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={isStoring}>
            {isStoring ? 'Importuji...' : 'Importovat'}
          </Button>
          {!isStoring && <ButtonLink href="/local-dbs">Zpět</ButtonLink>}
        </div>
      </form>
    </SetupScreen>
  )
}

import { MoreHorizontal } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDb } from '@/lib/local-db/DbContext'
import { deleteDatabase, exportDatabase } from '@/lib/local-db/localDatabases'
import {
  databaseTitle,
  defaultUser,
  userNotLoaded
} from '@/lib/local-db/localUser'

const normalize = (name: string) => name.normalize('NFC').trim()

export const DatabaseMenu = ({
  name,
  onDeleted
}: {
  name: string
  onDeleted: () => void
}) => {
  const { localUser } = useDb()
  const menuButton = useRef<HTMLButtonElement>(null)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [typedName, setTypedName] = useState('')
  const [isExporting, setIsExporting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const title = databaseTitle(name)

  const exportFile = () => {
    if (localUser === undefined) {
      toast.error(userNotLoaded)
      return
    }
    setIsExporting(true)
    toast.promise(exportDatabase(name, localUser ?? defaultUser), {
      loading: `Exportuji databázi ${title}...`,
      success: `Databáze ${title} je exportovaná.`,
      error: (error: Error) =>
        `Databázi ${title} se nepodařilo exportovat: ${error.message}`,
      finally: () => setIsExporting(false)
    })
  }

  const openDialog = () => {
    setTypedName('')
    setIsDialogOpen(true)
  }

  const remove = async (event: FormEvent) => {
    event.preventDefault()
    setIsDeleting(true)
    try {
      await deleteDatabase(name)
      setIsDialogOpen(false)
      toast.success(`Databáze ${title} je smazaná.`)
      onDeleted()
    } catch (error) {
      console.error(error)
      toast.error(
        `Databázi ${title} se nepodařilo smazat: ${(error as Error).message}`
      )
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={menuButton}
            variant="outline"
            size="icon"
            className="shrink-0"
            aria-label={`Další akce pro ${title}`}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={isExporting} onSelect={exportFile}>
            Exportovat
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={openDialog}>Smazat</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={isDialogOpen}
        onOpenChange={(isOpen) => setIsDialogOpen(isOpen || isDeleting)}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            menuButton.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-words px-6 sm:pl-0 leading-tight">
              Smazat databázi {title}?
            </DialogTitle>
            <DialogDescription>
              Zmizí z tohoto zařízení. Vrátí ji jen exportovaný soubor, nebo
              obnovovací fráze, pokud se databáze synchronizovala.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={remove} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="typed-name">Pro smazání napište její název</Label>
              <Input
                id="typed-name"
                value={typedName}
                onChange={(event) => setTypedName(event.target.value)}
                placeholder={title}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isExporting || isDeleting}
                onClick={exportFile}
              >
                Nejdřív exportovat
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  isExporting ||
                  isDeleting ||
                  normalize(typedName) !== normalize(title)
                }
              >
                {isDeleting ? 'Mažu...' : 'Smazat'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

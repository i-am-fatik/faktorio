import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { defaultRelay } from '@/lib/local-db/sync'

const noValues = { name: '', phrase: '', password: '', relay: defaultRelay }

export const AddSharedDatabase = ({
  isAdding,
  onAdd
}: {
  isAdding: boolean
  onAdd: (values: typeof noValues) => Promise<boolean>
}) => {
  const [values, setValues] = useState(noValues)

  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (await onAdd(values)) {
      setValues(noValues)
    }
  }
  const inputProps = (field: keyof typeof noValues) => ({
    id: `shared-database-${field}`,
    value: values[field],
    onChange: (event: FormEvent<HTMLInputElement>) =>
      setValues({ ...values, [field]: event.currentTarget.value }),
    autoComplete: 'off',
    spellCheck: false,
    required: true
  })

  return (
    <form onSubmit={add} className="space-y-2">
      <h3 className="text-xl">Obnovit databázi z obnovovací fráze</h3>
      <p className="text-sm text-fg-subtle">
        Po ztrátě zařízení vrátíte data ze synchronizačního serveru. Stejně
        přidáte databázi i na další zařízení.
      </p>
      <Label htmlFor="shared-database-name">Název v tomto zařízení</Label>
      <Input {...inputProps('name')} />
      <Label htmlFor="shared-database-phrase">Obnovovací fráze</Label>
      <Input {...inputProps('phrase')} />
      <Label htmlFor="shared-database-password">
        Heslo k frázi, pokud ho databáze má
      </Label>
      <Input {...inputProps('password')} type="password" required={false} />
      <Label htmlFor="shared-database-relay">
        Adresa synchronizačního serveru
      </Label>
      <Input
        {...inputProps('relay')}
        type="url"
        placeholder={defaultRelay}
      />
      <Button type="submit" disabled={isAdding}>
        {isAdding ? 'Obnovuji...' : 'Obnovit databázi'}
      </Button>
    </form>
  )
}

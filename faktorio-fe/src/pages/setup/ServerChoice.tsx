import { useId, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { defaultRelay } from '@/lib/local-db/sync'

export const ServerChoice = ({
  address,
  onChange
}: {
  address: string
  onChange: (address: string) => void
}) => {
  const id = useId()
  const [isOwn, setIsOwn] = useState(address !== defaultRelay)

  const choose = (choice: string) => {
    setIsOwn(choice === 'own')
    onChange(choice === 'own' ? '' : defaultRelay)
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Synchronizační server</legend>
      <RadioGroup value={isOwn ? 'own' : 'default'} onValueChange={choose}>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="default" id={`${id}-default`} />
          <Label htmlFor={`${id}-default`}>Server AGORA.GRIPE</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="own" id={`${id}-own`} />
          <Label htmlFor={`${id}-own`}>Vlastní server</Label>
        </div>
      </RadioGroup>
      {isOwn ? (
        <>
          <Label htmlFor={`${id}-address`}>Adresa vlastního serveru</Label>
          <Input
            id={`${id}-address`}
            type="url"
            value={address}
            onChange={(event) => onChange(event.target.value)}
            placeholder="wss://"
            autoComplete="off"
          />
        </>
      ) : (
        <p className="text-sm text-fg-subtle break-all">{defaultRelay}</p>
      )}
    </fieldset>
  )
}

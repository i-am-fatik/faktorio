import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { shortestPassword } from '@/lib/local-db/localUser'

export const NewPassword = ({
  password,
  passwordAgain,
  onPasswordChange,
  onPasswordAgainChange
}: {
  password: string
  passwordAgain: string
  onPasswordChange: (password: string) => void
  onPasswordAgainChange: (passwordAgain: string) => void
}) => (
  <>
    <div className="space-y-2">
      <Label htmlFor="password">Heslo k frázi (nepovinné)</Label>
      <Input
        id="password"
        type="password"
        value={password}
        onChange={(event) => {
          onPasswordChange(event.target.value)
          if (!event.target.value) {
            onPasswordAgainChange('')
          }
        }}
        autoComplete="new-password"
      />
      <p className="text-sm text-fg-subtle">
        Alespoň {shortestPassword} znaků. Databázi pak obnoví jen fráze spolu s
        heslem, uložte ho jinde než frázi.
      </p>
    </div>
    {password && (
      <div className="space-y-2">
        <Label htmlFor="password-again">Heslo k frázi znovu</Label>
        <Input
          id="password-again"
          type="password"
          value={passwordAgain}
          onChange={(event) => onPasswordAgainChange(event.target.value)}
          autoComplete="new-password"
        />
      </div>
    )}
  </>
)

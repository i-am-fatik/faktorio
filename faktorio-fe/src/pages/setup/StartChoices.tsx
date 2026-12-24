import { ButtonLink } from '@/components/ui/link'
import { SetupScreen } from './SetupScreen'

const choices = [
  {
    href: '/start/new',
    label: 'Začít nově',
    description: 'Nemám tu zatím žádné faktury.',
    variant: 'default'
  },
  {
    href: '/start/restore',
    label: 'Mám obnovovací frázi',
    description: 'Vrátím svá data nebo je přidám na další zařízení.',
    variant: 'outline'
  },
  {
    href: '/start/import',
    label: 'Mám soubor .sqlite',
    description: 'Otevřu dříve exportovanou databázi.',
    variant: 'outline'
  }
] as const

export const StartChoices = () => (
  <SetupScreen title="Jak chcete začít?">
    <p className="text-fg-subtle">
      Faktury zůstanou v tomto zařízení. Na server odcházejí jen zašifrované.
    </p>
    <ul className="list-none space-y-4">
      {choices.map(({ href, label, description, variant }) => (
        <li key={href} className="space-y-1">
          <ButtonLink href={href} variant={variant} className="w-full">
            {label}
          </ButtonLink>
          <p className="text-sm text-fg-subtle">{description}</p>
        </li>
      ))}
    </ul>
  </SetupScreen>
)

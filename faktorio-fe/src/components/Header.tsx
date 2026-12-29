import {
  SheetTrigger,
  SheetContent,
  SheetTitle,
  Sheet
} from '@/components/ui/sheet'
// Create Document Component
import { MountainIcon } from '../components/MountainIcon'
import { ButtonLink } from '../components/ui/link'
import { Button } from '../components/ui/button'
import {
  LucideMenu,
  LogOut,
  Database,
  ScrollIcon,
  Settings,
  User,
  BookOpen,
  Plus,
  Copy,
  FileText,
  Download,
  Users,
  Receipt,
  type LucideIcon
} from 'lucide-react'
import { accountsOffered, useAuth } from '../lib/AuthContext'
import { SyncStatus } from './SyncStatus'
import { ThemeToggle } from './ThemeToggle'
import { useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { focusPageHeading } from './PageHeading'
import { cn } from '@/lib/utils'
import { useDb } from '../lib/local-db/DbContext'
import { databaseTitle } from '../lib/local-db/localUser'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../components/ui/dropdown-menu'

const blogUrl = 'https://blog.faktorio.cz/'

type MenuItem = {
  href: string
  label: string
  detail?: string
  Icon: LucideIcon
  isCurrent: boolean
  isHighlighted?: boolean
}

const MenuLink = ({
  item: { href, label, detail, Icon, isCurrent, isHighlighted },
  className
}: {
  item: MenuItem
  className: string
}) => (
  <ButtonLink
    href={href}
    variant="ghost"
    isCurrent={isCurrent}
    className={cn(
      'gap-2 hover:bg-surface-strong aria-[current=page]:bg-surface-muted aria-[current=page]:font-bold',
      isHighlighted && 'border border-primary font-semibold',
      className
    )}
  >
    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
    <span>
      {label}
      {detail && (
        <span className="block truncate font-mono text-xs font-normal">
          {detail}
        </span>
      )}
    </span>
  </ButtonLink>
)
const phoneItemClass = 'h-auto min-h-11 justify-start px-4'

export const Header = () => {
  const { isSignedIn, user, logout } = useAuth()
  const { activeDbName } = useDb()
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [location, navigate] = useLocation()
  const pathBehindMenu = useRef(location)
  const rememberPathBehindMenu = (isOpen: boolean) => {
    if (isOpen) pathBehindMenu.current = window.location.pathname
  }
  const focusOpenedPage = (event: Event) => {
    if (pathBehindMenu.current !== window.location.pathname) {
      event.preventDefault()
      focusPageHeading()
    }
  }
  const [searchParams] = useSearchParams()

  // Check if this is a local user (from auth token in localStorage)
  const isLocalUser =
    typeof localStorage !== 'undefined' &&
    localStorage.getItem('auth_token')?.startsWith('local_')

  const isNewInvoice = location === '/new-invoice'
  const isFromTemplate = searchParams.get('fromTemplate') === 'true'
  const invoiceItems: MenuItem[] = [
    {
      href: '/new-invoice',
      label: 'Vystavit fakturu',
      Icon: Plus,
      isCurrent: isNewInvoice && !isFromTemplate,
      isHighlighted: true
    },
    {
      href: '/new-invoice?fromTemplate=true',
      label: 'Vystavit ze šablony',
      Icon: Copy,
      isCurrent: isNewInvoice && isFromTemplate
    },
    {
      href: '/invoices',
      label: 'Faktury',
      Icon: Receipt,
      isCurrent: location === '/' || location.startsWith('/invoices')
    },
    ...(isLocalUser
      ? []
      : [
          {
            href: '/received-invoices',
            label: 'Přijaté',
            Icon: Download,
            isCurrent: location === '/received-invoices'
          }
        ]),
    {
      href: '/xml-export',
      label: 'Export XML',
      Icon: FileText,
      isCurrent: location === '/xml-export'
    }
  ]
  const contacts: MenuItem = {
    href: '/contacts',
    label: 'Kontakty',
    Icon: Users,
    isCurrent: location.startsWith('/contacts')
  }
  const dataItems: MenuItem[] = [
    contacts,
    {
      href: '/my-details',
      label: 'Moje fakturační údaje',
      Icon: ScrollIcon,
      isCurrent: location === '/my-details'
    },
    ...(isLocalUser
      ? [
          {
            href: '/local-dbs',
            label: 'Lokální databáze',
            detail: activeDbName ? databaseTitle(activeDbName) : undefined,
            Icon: Database,
            isCurrent: location === '/local-dbs'
          }
        ]
      : [])
  ]

  const UserDropdownMenu = () => (
    <DropdownMenu onOpenChange={rememberPathBehindMenu}>
      <DropdownMenuTrigger asChild className="ml-3">
        {user?.pictureUrl ? (
          <button
            type="button"
            style={{
              backgroundImage: `url(${user.pictureUrl})`,
              backgroundSize: 'cover'
            }}
            aria-label="Uživatelský profil"
            className="h-8 w-8 rounded-full bg-surface-muted flex items-center justify-center cursor-pointer hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
          ></button>
        ) : (
          <button
            type="button"
            aria-label="Uživatelský profil"
            className="h-8 w-8 rounded-full bg-surface-muted flex items-center justify-center cursor-pointer hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
          >
            <User className="h-4 w-4 text-fg-emphasis" aria-hidden="true" />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={focusOpenedPage}>
        {isLocalUser && activeDbName ? (
          <>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => navigate('/my-details')}
            >
              <ScrollIcon className="mr-2 h-4 w-4" />
              Moje fakturační údaje
            </DropdownMenuItem>

            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => navigate('/local-dbs')}
            >
              <Database className="mr-2 h-4 w-4" />
              <span>Lokální databáze</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-default hover:bg-surface-subtle !opacity-100"
              disabled
            >
              <Database className="mr-2 h-4 w-4" />
              <span className="font-mono text-sm">
                {databaseTitle(activeDbName)}
              </span>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => navigate('/my-details')}
            >
              <ScrollIcon className="mr-2 h-4 w-4" />
              Moje fakturační údaje
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => navigate('/manage-login-details')}
            >
              <User className="mr-2 h-4 w-4" />
              <span>Přihlašovací údaje</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => navigate('/settings')}
            >
              <Settings className="mr-2 h-4 w-4" />
              <span>Nastavení</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              className="cursor-pointer"
              onClick={() => logout('/')}
            >
              <LogOut className="mr-2 h-4 w-4" />
              <span>Odhlásit se</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <header className="px-4 lg:px-6 h-14 flex items-center">
      <div className="flex items-center gap-4">
        <ButtonLink
          className="flex items-center justify-center"
          href="/"
          isCurrent={false}
        >
          <MountainIcon className="h-6 w-6" />
          <span className="sr-only">Faktorio</span>
        </ButtonLink>
        <Button
          asChild
          variant="link"
          className="hidden lg:flex items-center gap-2"
        >
          <a href={blogUrl}>
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Blog
          </a>
        </Button>
      </div>

      <nav className="ml-auto flex gap-4 sm:gap-6 items-center">
        <SyncStatus />
        {isSignedIn ? (
          <>
            {/* Mobile layout */}
            <div className="md:hidden flex items-center gap-4">
              <Sheet
                open={isMenuOpen}
                onOpenChange={(open) => {
                  rememberPathBehindMenu(open)
                  setIsMenuOpen(open)
                }}
              >
                <SheetTrigger asChild>
                  <Button
                    className="border-0 rounded-full p-2"
                    size="icon"
                    variant="outline"
                  >
                    <LucideMenu className="h-6 w-6" />
                    <span className="sr-only">Otevřít menu</span>
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="flex flex-col gap-0 overflow-y-auto pt-12"
                  aria-describedby={undefined}
                  onClick={(event) => {
                    if ((event.target as Element).closest('a')) {
                      setIsMenuOpen(false)
                    }
                  }}
                  onCloseAutoFocus={focusOpenedPage}
                >
                  <SheetTitle className="sr-only">Menu</SheetTitle>
                  <div className="divide-y">
                    {[invoiceItems, dataItems].map((items) => (
                      <div
                        key={items[0].href}
                        className="flex flex-col gap-1 py-3"
                      >
                        {items.map((item) => (
                          <MenuLink
                            key={item.href}
                            item={item}
                            className={phoneItemClass}
                          />
                        ))}
                      </div>
                    ))}
                    <div className="flex flex-col py-3">
                      <Button
                        asChild
                        variant="ghost"
                        className={cn('gap-2', phoneItemClass)}
                      >
                        <a href={blogUrl}>
                          <BookOpen className="h-4 w-4" aria-hidden="true" />
                          Blog
                        </a>
                      </Button>
                    </div>
                  </div>
                </SheetContent>
              </Sheet>

              <ThemeToggle className="ml-3 rounded-full" />
              <UserDropdownMenu />
            </div>

            {/* Desktop layout */}
            <div className="hidden md:flex justify-center items-center gap-1">
              {[...invoiceItems, contacts].map((item) => (
                <MenuLink
                  key={item.href}
                  item={item}
                  className="px-1.5 text-primary lg:px-2 max-lg:[&_svg]:hidden"
                />
              ))}

              <ThemeToggle className="ml-3 rounded-full" />
              <UserDropdownMenu />
            </div>
          </>
        ) : (
          <>
            {accountsOffered && (
              <>
                <ButtonLink
                  href="/login"
                  variant="link"
                  className="text-sm font-medium hover:underline underline-offset-4"
                >
                  Přihlásit se
                </ButtonLink>
                <ButtonLink
                  href="/signup"
                  variant="default"
                  className="text-sm font-medium"
                >
                  Registrovat
                </ButtonLink>
              </>
            )}
            <ThemeToggle className="rounded-full" />
          </>
        )}
      </nav>
    </header>
  )
}

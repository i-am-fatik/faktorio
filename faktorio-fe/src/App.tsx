import { lazy, Suspense } from 'react'
import { ThemeProvider } from 'next-themes'
import { Redirect, Route, Switch } from 'wouter'
// Create Document Component
import { LandingPage } from './pages/LandingPage'
import { SpinnerContainer } from './components/SpinnerContainer'
import { Toaster } from '@/components/ui/sonner'
import { useUser } from './lib/AuthContext'
import { accountsOffered, AuthProvider, useAuth } from './lib/AuthContext'
import { DbProvider, useDb } from './lib/local-db/DbContext'
import { databaseTitle } from './lib/local-db/localUser'

import { ErrorBoundary } from './ErrorBoundary'
import { Header } from './components/Header'
import { MissingPage } from './components/MissingPage'
import { RecoveryPhraseReminder } from './components/RecoveryPhraseReminder'
import { Alert, AlertDescription, AlertTitle } from './components/ui/alert'
import { Button } from './components/ui/button'

// Pages are code-split so a visitor only downloads the page they open
const InvoiceListPage = lazy(() =>
  import('./pages/InvoiceList/InvoiceListPage').then((m) => ({ default: m.InvoiceListPage }))
)
const ManifestPage = lazy(() =>
  import('./pages/ManifestPage').then((m) => ({ default: m.ManifestPage }))
)
const PrivacyPage = lazy(() =>
  import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage }))
)
const TermsOfServicePage = lazy(() =>
  import('./pages/TermsOfService').then((m) => ({ default: m.TermsOfServicePage }))
)
const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }))
)
const SignupPage = lazy(() =>
  import('./pages/SignupPage').then((m) => ({ default: m.SignupPage }))
)
const RequestPasswordResetPage = lazy(() =>
  import('./pages/RequestPasswordResetPage').then((m) => ({ default: m.RequestPasswordResetPage }))
)
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
)
const SignedInRoutes = lazy(() =>
  import('./SignedInRoutes').then((m) => ({ default: m.SignedInRoutes }))
)
const LocalDbManagementPage = lazy(() =>
  import('./pages/LocalDbManagementPage').then((m) => ({ default: m.LocalDbManagementPage }))
)
const SetupPages = lazy(() =>
  import('./pages/setup/SetupPages').then((m) => ({ default: m.SetupPages }))
)
const SharedInvoicePage = lazy(() =>
  import('@/pages/SharedInvoicePage').then((m) => ({ default: m.SharedInvoicePage }))
)

const RedirectToLocalDbs = () => <Redirect to="/local-dbs" replace />
const accountPage = <Page,>(page: Page) =>
  accountsOffered ? page : RedirectToLocalDbs

function AppContent() {
  const { isLoaded } = useUser()
  const { isSignedIn, hasServerAccount } = useAuth()
  const { localDatabase } = useDb()

  if (!isLoaded) {
    return <SpinnerContainer loading={true} />
  }

  return (
    <>
      <ErrorBoundary>
        <div className="flex flex-col min-h-[100dvh]">
          <Header />
          <main className="flex-1">
            <div className="container mx-auto px-2 py-4 md:p-4">
              {localDatabase && (
                <RecoveryPhraseReminder
                  {...localDatabase.recoveryPhrase}
                  sync={localDatabase.sync}
                />
              )}
              <Suspense fallback={<SpinnerContainer loading={true} />}>
                <Switch>
                  <Route
                    path="/"
                    component={
                      isSignedIn ? InvoiceListPage : accountPage(LandingPage)
                    }
                  />
                  <Route path="/login" component={accountPage(LoginPage)} />
                  <Route path="/local-dbs" component={LocalDbManagementPage} />
                  {!hasServerAccount && (
                    <Route path="/start/*?" component={SetupPages} />
                  )}
                  <Route path="/signup" component={accountPage(SignupPage)} />
                  <Route
                    path="/request-password-reset"
                    component={accountPage(RequestPasswordResetPage)}
                  />
                  <Route
                    path="/reset-password"
                    component={accountPage(ResetPasswordPage)}
                  />
                  <Route path="/manifest">{() => <ManifestPage />}</Route>
                  <Route path="/privacy">{() => <PrivacyPage />}</Route>
                  <Route path="/terms-of-service">
                    {() => <TermsOfServicePage />}
                  </Route>
                  {/* public shared invoice route */}
                  <Route path="/shared-invoice/:shareId" component={SharedInvoicePage} />

                  {isSignedIn && <SignedInRoutes />}

                  {/* Default route in a switch */}
                  <Route>
                    <MissingPage
                      title="Stránka neexistuje"
                      href="/"
                      offer="Přejít na začátek"
                    />
                  </Route>
                </Switch>
              </Suspense>
            </div>
          </main>
        </div>
      </ErrorBoundary>

      <Toaster />
    </>
  )
}

function AppWithLocalDb() {
  const { activeDbName, localDatabase, isLoading, error, leaveDatabase } =
    useDb()

  if (isLoading) {
    return <SpinnerContainer loading={true} />
  }
  if (activeDbName && !localDatabase) {
    return (
      <Alert className="m-4 w-auto">
        <AlertTitle>
          Lokální databázi {databaseTitle(activeDbName)} se nepodařilo otevřít
        </AlertTitle>
        <AlertDescription>
          <p>{error ?? 'Chybí údaje uživatele.'}</p>
          <div className="flex gap-2">
            <Button onClick={() => window.location.reload()}>
              Zkusit znovu
            </Button>
            <Button
              variant="outline"
              onClick={() => leaveDatabase(activeDbName)}
            >
              Přejít na seznam databází
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    )
  }
  return (
    <AuthProvider
      localDatabase={localDatabase ?? undefined}
      key={localDatabase?.user.id}
    >
      <AppContent />
    </AuthProvider>
  )
}

function App() {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <DbProvider>
        <AppWithLocalDb />
      </DbProvider>
    </ThemeProvider>
  )
}

export default App

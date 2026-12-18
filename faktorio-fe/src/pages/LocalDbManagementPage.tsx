import { useState, useEffect, useCallback, useRef } from 'react'
import {
  addSharedDatabase,
  createDatabase,
  deleteDatabase,
  exportDatabase,
  importDatabase,
  listDatabases
} from '../lib/local-db/localDatabases'
import { useDb } from '../lib/local-db/DbContext'
import { AddSharedDatabase } from '../components/AddSharedDatabase'
import { SyncSettings } from '../components/SyncSettings'
import { useAuth } from '../lib/AuthContext'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Button } from '../components/ui/button'
import { Textarea } from '../components/ui/textarea'
import { Download, Upload, Database, LogOut, Settings } from 'lucide-react'
import { createId } from '@paralleldrive/cuid2'
import { UserSelectType } from 'faktorio-db/schema'

const defaultUser: UserSelectType = {
  id: createId(),
  name: 'uzivatel',
  email: '',
  passwordHash: null,
  pictureUrl: null,
  googleId: null,
  createdAt: new Date(),
  updatedAt: new Date()
}

const userNotLoaded =
  'Uložené uživatelské údaje se nenačetly. Obnovte stránku a zkuste to znovu.'

const defaultEnvVars = `JWT_SECRET=lsk_${createId()}
# nepovinne
OPENROUTER_API_KEY=
VAPID_PRIVATE_KEY=
VAPID_PUBLIC_KEY=
VAPID_SUBJECT=mailto:admin@example.com
`

export function LocalDbManagementPage() {
  const [dbFiles, setDbFiles] = useState<string[]>()
  const [newDbName, setNewDbName] = useState('')
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)
  const [isDeleting, setIsDeleting] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState<string | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [isDeactivating, setIsDeactivating] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // User form state
  const [userFullName, setUserFullName] = useState('')
  const [userEmail, setUserEmail] = useState('')
  const [isSavingUser, setIsSavingUser] = useState(false)

  // Environment variables state
  const [envVars, setEnvVars] = useState('')
  const [isSavingEnv, setIsSavingEnv] = useState(false)

  const {
    activeDbName,
    localDatabase,
    setActiveDatabase,
    clearActiveDatabase,
    isLoading: isDbLoading,
    error: openingError,
    forgetError,
    localUser,
    setLocalUser
  } = useDb()
  const [error, setError] = useState(openingError)
  useEffect(forgetError, [forgetError])
  const { token, logout } = useAuth()
  const isLocalUser = token?.startsWith('local_')

  // Load environment variables from localStorage
  const loadEnvVars = useCallback(() => {
    const stored = localStorage.getItem('local_env_vars')
    if (stored) {
      setEnvVars(stored)
    } else {
      setEnvVars(defaultEnvVars)
    }
  }, [])

  // Initialize default user if none exists
  useEffect(() => {
    console.log('localUser', localUser)
    if (localUser === null) {
      setLocalUser(defaultUser)
      setUserFullName(defaultUser.name)
      setUserEmail(defaultUser.email)
    } else if (localUser) {
      setUserFullName(localUser.name)
      setUserEmail(localUser.email)
    }
    loadEnvVars()
  }, [localUser, setLocalUser, loadEnvVars])

  const loadFiles = useCallback(async () => {
    setLoading(true)
    try {
      setDbFiles(await listDatabases())
    } catch (err: any) {
      console.error('Error loading database files:', err)
      setError(`Seznam databází se nepodařilo načíst: ${err.message}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadFiles()
  }, [loadFiles])

  // Auto-hide success messages after 5 seconds
  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(null), 5000)
      return () => clearTimeout(timer)
    }
  }, [success])

  // Helper function to store authentication token for local mode
  const storeLocalAuthToken = (user: UserSelectType) => {
    // Create a "fake" token for local mode
    const token = `local_${user.id}`
    // Store auth info in localStorage, similar to how regular login works
    localStorage.setItem('auth_token', token)
    localStorage.setItem(
      'auth_user',
      JSON.stringify({
        id: user.id,
        email: user.email,
        fullName: user.name,
        isLocalUser: true // Add a flag to indicate this is a local user
      })
    )
  }

  const createNamedDatabase = async (
    name: string,
    create: (filename: string) => Promise<void>
  ) => {
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Název databáze nemůže být prázdný.')
      return false
    }

    // Basic validation for filename characters (optional but good practice)
    if (!/^[a-zA-Z0-9_-]+$/.test(trimmedName)) {
      setError(
        'Název databáze může obsahovat pouze písmena, číslice, podtržítka a pomlčky.'
      )
      return false
    }

    const filename = `${trimmedName}.sqlite`

    // Check if file already exists in the tracked list
    if (dbFiles?.includes(filename)) {
      setError(`Databáze '${filename}' již existuje.`)
      return false
    }

    setIsCreating(true)
    setError(null)
    try {
      console.log(`Creating database: ${filename}`)
      await create(filename)
      await loadFiles()
      setSuccess(`Databáze '${filename}' byla úspěšně vytvořena.`)
      return true
    } catch (err: any) {
      console.error('Error creating database:', err)
      setError(
        `Nepodařilo se vytvořit databázi: ${err.message || 'Neznámá chyba'}`
      )
      return false
    } finally {
      setIsCreating(false)
    }
  }

  const handleCreateDb = async () => {
    if (await createNamedDatabase(newDbName, createDatabase)) {
      setNewDbName('') // Clear input
    }
  }

  const handleLoadDb = async (filename: string) => {
    setError(null)
    setSuccess(null)

    if (localUser === undefined) {
      setError(userNotLoaded)
      return
    }
    // Check if user details are set before allowing database activation
    if (!localUser) {
      setError('Před načtením databáze musíte nastavit uživatelské údaje.')
      return
    }

    try {
      const result = await setActiveDatabase(filename)
      if (result) {
        // If we have local user info, set up auth token

        storeLocalAuthToken(localUser)

        setSuccess(
          `Databáze '${filename}' byla úspěšně načtena a nastavena jako aktivní.`
        )
      } else {
        setError(`Nepodařilo se načíst databázi '${filename}'.`)
      }
    } catch (err: any) {
      console.error('Error loading database:', err)
      setError(`Chyba při načítání databáze: ${err.message || 'Neznámá chyba'}`)
    }
  }

  const handleDeleteDb = async (filename: string) => {
    if (!confirm(`Opravdu chcete smazat databázi '${filename}'?`)) {
      return
    }

    setError(null)
    setSuccess(null)
    setIsDeleting(filename)
    try {
      await deleteDatabase(filename)
      await loadFiles() // Refresh the list
      setSuccess(`Databáze '${filename}' byla úspěšně smazána.`)
    } catch (err: any) {
      console.error('Error deleting database:', err)
      setError(`Chyba při mazání databáze: ${err.message || 'Neznámá chyba'}`)
    } finally {
      setIsDeleting(null)
    }
  }

  const handleDeactivateDb = async () => {
    if (!activeDbName) return

    setError(null)
    setSuccess(null)
    setIsDeactivating(true)

    try {
      // Clear the active database in DbContext
      clearActiveDatabase()

      logout()

      setSuccess(`Databáze '${activeDbName}' byla deaktivována.`)
    } catch (err: any) {
      console.error('Error deactivating database:', err)
      setError(
        `Chyba při deaktivaci databáze: ${err.message || 'Neznámá chyba'}`
      )
    } finally {
      setIsDeactivating(false)
    }
  }

  const handleSaveUser = () => {
    if (localUser === undefined) {
      setError(userNotLoaded)
      return
    }
    if (!userFullName.trim()) {
      setError('Jméno je povinný údaj.')
      return
    }

    setIsSavingUser(true)
    setError(null)
    try {
      // Create and save the user
      const userData = {
        ...(localUser ?? defaultUser),
        name: userFullName.trim(),
        email: userEmail.trim()
      }
      setLocalUser(userData)
      setSuccess('Uživatelské údaje byly úspěšně uloženy.')
      setIsSavingUser(false)
    } catch (err: any) {
      console.error('Error saving user:', err)
      setError(
        `Nepodařilo se uložit uživatelské údaje: ${err.message || 'Neznámá chyba'}`
      )
      setIsSavingUser(false)
    }
  }

  const handleExportDb = async (filename: string) => {
    setError(null)
    setSuccess(null)
    if (localUser === undefined) {
      setError(userNotLoaded)
      return
    }
    setIsExporting(filename)
    try {
      await exportDatabase(filename, localUser ?? defaultUser)
      setSuccess(`Databáze '${filename}' byla úspěšně exportována.`)
    } catch (err: any) {
      console.error('Error exporting database:', err)
      setError(`Chyba při exportu databáze: ${err.message || 'Neznámá chyba'}`)
    } finally {
      setIsExporting(null)
    }
  }

  const handleImportDb = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    const file = files[0]
    setError(null)
    setSuccess(null)
    if (localUser === undefined) {
      setError(userNotLoaded)
      return
    }
    setIsImporting(true)

    try {
      await importDatabase(file, localUser?.id ?? defaultUser.id)
      await loadFiles() // Refresh the list
      setSuccess(`Databáze '${file.name}' byla úspěšně importována.`)
      // Reset the file input
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    } catch (err: any) {
      console.error('Error importing database:', err)
      setError(`Chyba při importu databáze: ${err.message || 'Neznámá chyba'}`)
    } finally {
      setIsImporting(false)
    }
  }

  const handleSaveEnvVars = () => {
    setIsSavingEnv(true)
    setError(null)
    try {
      localStorage.setItem('local_env_vars', envVars)
      setSuccess('Proměnné prostředí byly úspěšně uloženy.')
    } catch (err: any) {
      console.error('Error saving env vars:', err)
      setError(
        `Nepodařilo se uložit proměnné prostředí: ${err.message || 'Neznámá chyba'}`
      )
    } finally {
      setIsSavingEnv(false)
    }
  }

  const renderUserForm = () => {
    if (token && !isLocalUser) {
      return (
        <div className="bg-warning-subtle border border-warning-line text-warning px-4 py-3 rounded">
          <p>
            Jste přihlášeni pomocí standardního účtu. Pro nastavení údajů pro
            lokální databázi se odhlašte.
          </p>
        </div>
      )
    }

    return (
      <div className="space-y-2 p-4 bg-surface-subtle rounded-lg border">
        <h3 className="text-xl">Nastavení uživatelských údajů</h3>
        <p className="text-sm text-fg-subtle">
          Pro používání lokální databáze potřebujete nastavit vaše údaje. Tyto
          údaje budou použity pouze lokálně.
        </p>

        <div className="space-y-3">
          <div>
            <Label htmlFor="fullName" className="text-sm font-medium">
              Celé jméno
            </Label>
            <Input
              id="fullName"
              type="text"
              value={userFullName}
              onChange={(e) => setUserFullName(e.target.value)}
              placeholder="Jan Novák"
              className="mt-1"
              disabled={isSavingUser}
            />
          </div>

          <div>
            <Label htmlFor="email" className="text-sm font-medium">
              E-mail
            </Label>
            <Input
              id="email"
              type="email"
              value={userEmail}
              onChange={(e) => setUserEmail(e.target.value)}
              placeholder="jan.novak@example.com"
              className="mt-1"
              disabled={isSavingUser}
            />
          </div>

          <Button
            onClick={handleSaveUser}
            disabled={isSavingUser || !userFullName.trim()}
            className="w-full"
          >
            {isSavingUser ? 'Ukládám...' : 'Uložit údaje'}
          </Button>
        </div>
      </div>
    )
  }

  const renderEnvVarsForm = () => {
    if (token && !isLocalUser) {
      return null
    }

    return (
      <div className="space-y-2 p-4 bg-surface-subtle rounded-lg border">
        <h3 className="text-xl flex items-center">
          <Settings className="h-5 w-5 mr-2" />
          Nastavení proměnných prostředí
        </h3>
        <p className="text-sm text-fg-subtle">
          Zadejte proměnné prostředí pro lokální běh aplikace. Formát:
          KLÍČ=hodnota (jeden pár na řádek). Nepovinné-klíče jsou potřeba jen
          pro některé funkce.
        </p>

        <div className="space-y-3">
          <div>
            <Label htmlFor="envVars" className="text-sm font-medium">
              Proměnné prostředí
            </Label>
            <Textarea
              id="envVars"
              value={envVars}
              onChange={(e) => setEnvVars(e.target.value)}
              placeholder={defaultEnvVars}
              className="mt-1 font-mono text-sm"
              rows={10}
              disabled={isSavingEnv}
            />
          </div>

          <Button
            onClick={handleSaveEnvVars}
            disabled={isSavingEnv}
            className="w-full"
          >
            {isSavingEnv ? 'Ukládám...' : 'Uložit proměnné prostředí'}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <h3 className="text-2xl font-bold">Správa lokálních databází</h3>

      {success && (
        <div className="bg-success-subtle border border-success-line text-success-strong px-4 py-3 rounded">
          {success}
        </div>
      )}

      {error && (
        <div className="bg-danger-subtle border border-danger-line text-danger-strong px-4 py-3 rounded">
          {error}
        </div>
      )}

      {/* User form always visible when not authenticated or when in local mode */}
      {(!token || isLocalUser) && !activeDbName && renderUserForm()}

      {/* Environment variables form */}
      {(!token || isLocalUser) && renderEnvVarsForm()}

      {activeDbName && (
        <div className="bg-info-subtle border border-info-line text-info-strong px-4 py-3 rounded flex justify-between items-center">
          <div>
            <span className="font-bold">Aktivní databáze:</span>{' '}
            <span className="font-mono">{activeDbName}</span>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={handleDeactivateDb}
            disabled={isDeactivating}
          >
            <LogOut className="h-4 w-4 mr-2" />
            {isDeactivating ? 'Deaktivuji...' : 'Deaktivovat'}
          </Button>
        </div>
      )}

      {localDatabase && (
        <SyncSettings
          key={localDatabase.user.id}
          sync={localDatabase.sync}
          recoveryPhrase={localDatabase.recoveryPhrase}
        />
      )}

      <div className="space-y-2">
        <h3 className="text-xl">Existující databáze</h3>
        {loading ? (
          <p>Načítám seznam...</p>
        ) : dbFiles?.length === 0 ? (
          <p>Nebyly nalezeny žádné lokální databáze. Vytvořte nějakou níže.</p>
        ) : (
          <ul className="divide-y">
            {dbFiles?.map((file) => (
              <li
                key={file}
                className="py-2 flex items-center justify-between group"
              >
                <span className="font-mono flex items-center">
                  <Database className="h-4 w-4 mr-2" />
                  {file}
                  {activeDbName === file && (
                    <span className="ml-2 px-2 py-0.5 bg-info-subtle text-info-strong text-xs rounded-full">
                      Aktivní
                    </span>
                  )}
                </span>
                <div className="space-x-2">
                  <Button
                    onClick={() => handleLoadDb(file)}
                    disabled={
                      isDbLoading ||
                      isImporting ||
                      isDeleting === file ||
                      activeDbName === file ||
                      isExporting === file
                    }
                    variant="default"
                    size="sm"
                  >
                    {isDbLoading && activeDbName !== file
                      ? 'Načítám...'
                      : 'Načíst'}
                  </Button>
                  <Button
                    onClick={() => handleExportDb(file)}
                    disabled={isExporting === file}
                    variant="outline"
                    size="sm"
                  >
                    <Download className="h-4 w-4 mr-1" />
                    {isExporting === file ? 'Exportuji...' : 'Export'}
                  </Button>
                  <Button
                    onClick={() => handleDeleteDb(file)}
                    disabled={
                      isDbLoading || isDeleting === file || isExporting === file
                    }
                    variant="destructive"
                    size="sm"
                  >
                    {isDeleting === file ? 'Mažu...' : 'Smazat'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="text-xl">Vytvořit novou databázi</h3>
        <div className="flex space-x-2">
          <Input
            type="text"
            value={newDbName}
            onChange={(e) => setNewDbName(e.target.value)}
            placeholder="Zadejte název databáze (např. muj_projekt)"
            className="flex-grow"
            disabled={isCreating}
          />
          <Button
            onClick={handleCreateDb}
            disabled={isCreating || !newDbName.trim()}
            variant="default"
          >
            {isCreating ? 'Vytvářím...' : 'Vytvořit .sqlite'}
          </Button>
        </div>
      </div>

      <AddSharedDatabase
        isAdding={isCreating}
        onAdd={({ name, phrase, relay }) =>
          createNamedDatabase(name, (filename) =>
            addSharedDatabase(filename, phrase, relay)
          )
        }
      />

      <div className="space-y-2">
        <h3 className="text-xl">Importovat databázi</h3>
        <div className="flex space-x-2 items-center">
          <Input
            type="file"
            ref={fileInputRef}
            accept=".sqlite"
            aria-label="Importovat databázi (.sqlite)"
            onChange={handleImportDb}
            disabled={isImporting}
            className="flex-grow"
          />
          <Button
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
          >
            <Upload className="h-4 w-4 mr-2" />
            {isImporting ? 'Importuji...' : 'Importovat'}
          </Button>
        </div>
        <p className="text-sm text-fg-muted">
          Vyberte soubor .sqlite pro import do aplikace.
        </p>
      </div>
    </div>
  )
}

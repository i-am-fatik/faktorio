import initSqlJs, { Database, SqlValue } from 'sql.js'
import sqlJsWasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { localDBMigrations } from './migrations'

const LOCAL_DB_LIST_KEY = 'faktorio_local_db_files'

async function getSqlJs() {
  return initSqlJs({
    useOldExtensionFunctions: true,
    locateFile: () => sqlJsWasm
  })
}

export async function getOpfsRoot() {
  return navigator.storage.getDirectory()
}

export const readDatabaseFile = async (filename: string) => {
  const root = await getOpfsRoot()
  try {
    const fileHandle = await root.getFileHandle(filename)
    const file = await fileHandle.getFile()
    return new Uint8Array(await file.arrayBuffer())
  } catch (error) {
    if ((error as DOMException).name === 'NotFoundError') {
      return undefined
    }
    throw error
  }
}

// Function to get the list of tracked DB files from local storage
export function getTrackedDbFiles(): string[] {
  const stored = localStorage.getItem(LOCAL_DB_LIST_KEY)
  return stored ? JSON.parse(stored) : []
}

// Function to update the list of tracked DB files in local storage
function updateTrackedDbFiles(files: string[]): void {
  localStorage.setItem(LOCAL_DB_LIST_KEY, JSON.stringify(files))
}

// Function to remove a DB file from the tracked list
function removeTrackedDbFile(filename: string): void {
  const currentFiles = getTrackedDbFiles()
  const updatedFiles = currentFiles.filter((file) => file !== filename)
  updateTrackedDbFiles(updatedFiles)
}

async function runMigrations(db: Database): Promise<void> {
  db.run(
    'CREATE TABLE IF NOT EXISTS __migrations (name TEXT PRIMARY KEY NOT NULL);'
  )

  const queryResult = db.exec('SELECT name FROM __migrations;')
  let appliedMigrations: SqlValue[] = []

  if (queryResult.length > 0 && queryResult[0] && queryResult[0].values) {
    appliedMigrations = queryResult[0].values.map((row: SqlValue[]) => row[0])
  }

  for (const [migrationName, migration] of Object.entries(localDBMigrations)) {
    if (appliedMigrations.includes(migrationName)) {
      continue
    }
    const statements = migration
      .split('--> statement-breakpoint')
      .filter((stmt) => stmt.trim())
    for (const statement of statements) {
      try {
        db.run(statement)
      } catch (error) {
        console.error('Migration error:', error)
        console.error('Failed statement:', statement)
        throw new Error(`Migration failed for statement: ${statement}`) // Re-throw to signal failure
      }
    }
    db.run('INSERT INTO __migrations (name) VALUES (?)', [migrationName])
  }
}

export const openMigratedDatabase = async (content?: Uint8Array) => {
  const SQL = await getSqlJs()
  const database = new SQL.Database(content)
  await runMigrations(database)
  return database
}

export const deleteDatabaseFile = async (filename: string) => {
  const root = await getOpfsRoot()
  try {
    await root.removeEntry(filename)
  } catch (error) {
    if ((error as DOMException).name !== 'NotFoundError') {
      throw error
    }
  }
  removeTrackedDbFile(filename)
}

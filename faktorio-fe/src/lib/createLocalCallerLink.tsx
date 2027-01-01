import { TRPCClientError, TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { TRPCResponseMessage } from '@trpc/server/unstable-core-do-not-import'
import { inferRouterContext } from '@trpc/server'
import { trpcContext, type TrpcContext } from 'faktorio-api/src/trpcContext'
import { AppRouter, appRouter } from 'faktorio-api/src/trpcRouter'
import * as schema from 'faktorio-db/schema'
import { LibSQLDatabase } from 'drizzle-orm/libsql'
import type { LocalDatabase } from './local-db/localDatabases'
import type { LocalWriteContext } from './local-db/seenInvoices'

export const createCaller: (
  ctx: TrpcContext
) => ReturnType<typeof appRouter.createCaller> =
  trpcContext.createCallerFactory(appRouter)

export interface LocalCallerLinkOptions<TRouter extends AppRouter> {
  router: TRouter
  runMutation: LocalDatabase['change']
  createContext: () =>
    Promise<inferRouterContext<TRouter>> | inferRouterContext<TRouter>
}

const localEnv = {
  TURSO_DATABASE_URL: '',
  TURSO_AUTH_TOKEN: '',
  JWT_SECRET: 'local_secret_key',
  OPENROUTER_API_KEY: '',
  VAPID_PRIVATE_KEY: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_SUBJECT: 'mailto:admin@example.com'
}

const forgetVariablesOfOlderVersions = () =>
  localStorage.removeItem('local_env_vars')

/**
 * Creates a tRPC link that executes procedures locally using the router's createCaller.
 */
export function createLocalCallerLink<TRouter extends AppRouter>(
  opts: LocalCallerLinkOptions<TRouter>
): TRPCLink<TRouter> {
  forgetVariablesOfOlderVersions()
  return () => {
    // This function is called for each operation
    return ({ op }) => {
      // Returns an observable for the operation result
      return observable((observer) => {
        const { path, input, type, id } = op
        const { seenInvoices, composeInput }: LocalWriteContext = op.context

        // Asynchronously create the context, then the caller
        Promise.resolve(opts.createContext())
          .then((ctx) => {
            // Create the caller with the resolved context
            const caller = createCaller(ctx)
            // Dynamically access the procedure function on the caller
            const procedureFn = path
              .split('.')
              .reduce(
                (obj, key) => obj?.[key as keyof typeof obj],
                caller as any
              )

            if (typeof procedureFn !== 'function') {
              throw new Error(`Procedure not found at path: ${path}`)
            }

            // Execute the procedure
            return type === 'mutation'
              ? opts.runMutation(
                  async () =>
                    procedureFn(composeInput ? await composeInput() : input),
                  seenInvoices
                )
              : procedureFn(input)
          })
          .then((data) => {
            // Successfully executed
            const response: TRPCResponseMessage = {
              id,
              result: {
                type: 'data',
                data
              }
            }

            console.debug(response)
            observer.next(response)
            observer.complete()
          })
          .catch((cause) => {
            // Handle errors
            console.error(cause)
            observer.error(TRPCClientError.from(cause))
          })

        // No cleanup needed for simple caller execution
        return () => {}
      })
    }
  }
}

/** The tRPC link for local mode: runs the API router in the browser against the local database */
export function createLocalRunLink(
  localDatabase: LocalDatabase
): TRPCLink<AppRouter> {
  return createLocalCallerLink({
    runMutation: localDatabase.change,
    router: appRouter,

    createContext: () => {
      return {
        env: localEnv,
        cnbRatesUrl: '/cnb-rates',
        req: {} as Request,
        generateToken: () => Promise.resolve(''),
        sendEmail: () => Promise.resolve(),
        user: localDatabase.user,
        db: localDatabase.db as any as LibSQLDatabase<typeof schema>, // gotta do this conversion, because drizzle types don't work when we define db as union of LibSQL and SQLJs
        googleGenAIFileManager: {} as any,
        googleGenAI: {} as any
      }
    }
  })
}

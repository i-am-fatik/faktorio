import type { EvoluError } from '@evolu/common'
import type { EvoluErrorDep } from '@evolu/common/local-first'
import { get, has } from 'lodash-es'

type FailureType = EvoluError['type'] | 'OneTabOnlyError'

const reasons: Record<FailureType, string> = {
  OneTabOnlyError:
    'Tento prohlížeč umí mít Faktorio otevřené jen v jedné kartě. Zavřete ostatní karty s Faktoriem a obnovte stránku.',
  OtherBuildRunningError:
    'V jiné kartě běží jiná verze aplikace. Zavřete ostatní karty s Faktoriem a zkuste to znovu.',
  DatabaseHeldError:
    'Data drží jiná karta nebo prohlížeč. Zavřete ostatní karty s Faktoriem, případně restartujte prohlížeč, a obnovte stránku.',
  UnsupportedDbVersionError:
    'Data uložila novější verze aplikace. Zavřete všechny karty s Faktoriem a otevřete ho znovu.',
  UnknownError:
    'Úložiště v prohlížeči selhalo. Uvolněte v zařízení místo, zavřete ostatní karty s Faktoriem a obnovte stránku.'
}

export class EvoluFailure extends Error {
  constructor(readonly type: FailureType) {
    super(reasons[type])
  }
}

const isKnown = (type: unknown): type is FailureType =>
  has(reasons, String(type))

const withReason = (error: unknown) => {
  const refusal = get(error, 'cause', error)
  const type = [get(refusal, 'error.type'), get(refusal, 'type')].find(isKnown)
  return type ? new EvoluFailure(type) : error
}

export const runUntilEvoluFails = async <Answer>(
  evoluError: EvoluErrorDep['evoluError'],
  operation: () => Promise<Answer>
) => {
  let stopWatching = () => {}
  const failure = new Promise<never>((_, reject) => {
    stopWatching = evoluError.subscribe(() => {
      const error = evoluError.get()
      if (error) {
        reject(new EvoluFailure(error.type))
      }
    })
  })
  try {
    return await Promise.race([failure, operation()])
  } catch (error) {
    throw withReason(error)
  } finally {
    stopWatching()
  }
}

const answerTimeout = 3_000

const failWhenLate = (error: EvoluError) =>
  new Promise<never>((_, reject) =>
    setTimeout(() => reject(new EvoluFailure(error.type)), answerTimeout)
  )

export const waitForAnswer = (
  evoluError: EvoluErrorDep['evoluError'],
  ask: () => Promise<unknown>
) => {
  const earlierError = evoluError.get()
  return runUntilEvoluFails(evoluError, () =>
    earlierError ? Promise.race([ask(), failWhenLate(earlierError)]) : ask()
  )
}

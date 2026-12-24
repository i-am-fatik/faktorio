import { Redirect, Route, Switch } from 'wouter'
import { useDb } from '@/lib/local-db/DbContext'
import { BillingDetails } from './BillingDetails'
import { ImportDatabase } from './ImportDatabase'
import { NewDatabase } from './NewDatabase'
import { PhraseStep } from './PhraseStep'
import { RestoreDatabase } from './RestoreDatabase'
import { StartChoices } from './StartChoices'
import { SyncStep } from './SyncStep'

export const SetupPages = () => {
  const { localDatabase } = useDb()
  return (
    <Switch>
      <Route path="/start">
        <StartChoices />
      </Route>
      <Route path="/start/new" component={NewDatabase} />
      <Route path="/start/restore" component={RestoreDatabase} />
      <Route path="/start/import" component={ImportDatabase} />
      {localDatabase && (
        <>
          <Route path="/start/phrase">
            <PhraseStep {...localDatabase} />
          </Route>
          <Route path="/start/details" component={BillingDetails} />
          <Route path="/start/sync">
            <SyncStep {...localDatabase} />
          </Route>
        </>
      )}
      <Route>
        <Redirect to="/local-dbs" replace />
      </Route>
    </Switch>
  )
}

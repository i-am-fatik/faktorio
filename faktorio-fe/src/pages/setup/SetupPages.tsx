import { Redirect, Route, Switch } from 'wouter'
import { useDb } from '@/lib/local-db/DbContext'
import { BillingDetails } from './BillingDetails'
import { NewDatabase } from './NewDatabase'
import { PhraseStep } from './PhraseStep'

export const SetupPages = () => {
  const { localDatabase } = useDb()
  return (
    <Switch>
      <Route path="/start/new" component={NewDatabase} />
      {localDatabase && (
        <Route path="/start/phrase">
          <PhraseStep {...localDatabase} />
        </Route>
      )}
      {localDatabase && (
        <Route path="/start/details" component={BillingDetails} />
      )}
      <Route>
        <Redirect to="/local-dbs" replace />
      </Route>
    </Switch>
  )
}

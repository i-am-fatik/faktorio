import { Redirect, Route, Switch } from 'wouter'
import { NewDatabase } from './NewDatabase'

export const SetupPages = () => (
  <Switch>
    <Route path="/start/new" component={NewDatabase} />
    <Route>
      <Redirect to="/local-dbs" replace />
    </Route>
  </Switch>
)

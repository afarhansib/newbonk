import { render } from 'solid-js/web'
import { Navigate, Route, Router } from '@solidjs/router'
import App from './App'
import ChatScreen from './screens/Chat'
import FleetScreen from './screens/Fleet'
import MapScreen from './screens/Map'
import RaidsScreen from './screens/Raids'
import SettingsScreen from './screens/Settings'
import SkinsScreen from './screens/Skins'
import StatusScreen from './screens/Status'
import TradesScreen from './screens/Trades'
import './index.css'

const root = document.getElementById('root')
if (root) {
  render(() => (
    <Router root={App}>
      <Route path="/" component={() => <Navigate href="/status" />} />
      <Route path="/status" component={StatusScreen} />
      <Route path="/map" component={() => <MapScreen active />} />
      <Route path="/chat" component={ChatScreen} />
      <Route path="/raids" component={RaidsScreen} />
      <Route path="/trades" component={TradesScreen} />
      <Route path="/skins" component={SkinsScreen} />
      <Route path="/fleet" component={FleetScreen} />
      <Route path="/settings" component={SettingsScreen} />
      <Route path="/about" component={() => <Navigate href="/settings" />} />
      <Route path="*404" component={() => <Navigate href="/status" />} />
    </Router>
  ), root)
}

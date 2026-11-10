import { render } from 'solid-js/web'
import { Navigate, Route, Router } from '@solidjs/router'
import App from './App'
import AboutScreen from './screens/About'
import ChatScreen from './screens/Chat'
import MapScreen from './screens/Map'
import StatusScreen from './screens/Status'
import './index.css'

const root = document.getElementById('root')
if (root) {
  render(() => (
    <Router root={App}>
      <Route path="/" component={() => <Navigate href="/status" />} />
      <Route path="/status" component={StatusScreen} />
      <Route path="/map" component={() => <MapScreen active />} />
      <Route path="/chat" component={ChatScreen} />
      <Route path="/about" component={AboutScreen} />
      <Route path="*404" component={() => <Navigate href="/status" />} />
    </Router>
  ), root)
}

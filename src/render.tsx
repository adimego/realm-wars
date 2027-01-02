import './game/sim/engine';
import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    try {
      void navigator.serviceWorker.register('/realm-wars/sw.js', { scope: '/realm-wars/', updateViaCache: 'none' }).catch(() => {});
    } catch { /* restricted in-app browser */ }
  });
}

const startup = window as unknown as {
  __realmReady?: boolean;
  __realmStartup?: { show(kind: 'load' | 'unsupported'): void; supported: boolean };
};

class GameErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) {
    console.error('Realm Wars stopped unexpectedly', error);
    // Replace the root contents after React finishes committing the failed render.
    setTimeout(() => startup.__realmStartup?.show('load'), 0);
  }
  render() { return this.state.failed ? null : this.props.children; }
}

if (startup.__realmStartup && !startup.__realmStartup.supported) {
  startup.__realmStartup.show('unsupported');
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <GameErrorBoundary>
        <App />
      </GameErrorBoundary>
    </StrictMode>,
  );
}
try {
  const url = new URL(window.location.href);
  if (url.searchParams.has('reload')) {
    url.searchParams.delete('reload');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
} catch { /* keep the current address */ }
// Dynamic imports finish after the window load event in some cases; register immediately then.
if (document.readyState === 'complete' && 'serviceWorker' in navigator) {
  try {
    void navigator.serviceWorker.register('/realm-wars/sw.js', { scope: '/realm-wars/', updateViaCache: 'none' }).catch(() => {});
  } catch { /* restricted in-app browser */ }
}
requestAnimationFrame(() => { startup.__realmReady = true; });

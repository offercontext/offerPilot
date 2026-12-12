import AuthGate from './components/AuthGate';
import AppShell from './layout/AppShell';
import { TailoringHost } from './features/personalFit/tailoring/TailoringHost';

export default function App() {
  return (
    <AuthGate>
      <TailoringHost><AppShell /></TailoringHost>
    </AuthGate>
  );
}

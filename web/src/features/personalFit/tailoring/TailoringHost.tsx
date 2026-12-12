import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from 'react';
import { Modal, Spin } from 'antd';
import type { WorkspaceProps } from './Workspace';

type Owner = Omit<WorkspaceProps, 'onBack'>;
const Workspace = lazy(() => import('./Workspace'));
const Context = createContext<{ active: boolean; open: (owner: Owner) => void } | null>(null);

export function useTailoring() {
  return useContext(Context);
}

// Login owns the session, not the review stage or a cached JD query. Their
// refreshes can remove either entry point while a write is in flight. Keep
// the original target and the exact retry request alive until explicit exit.
export function TailoringHost({ children }: { children: ReactNode }) {
  const [owner, setOwner] = useState<Owner | null>(null);
  function back() { setOwner(null); }
  return <Context.Provider value={{ active: !!owner, open: target => setOwner(current => current ?? target) }}>
    {children}
    {owner && <Suspense fallback={<Modal open footer={null} onCancel={back}><Spin /></Modal>}>
      <Workspace {...owner} onBack={back} onClose={() => { back(); owner.onClose(); }} />
    </Suspense>}
  </Context.Provider>;
}

import { useMemo, useState, type ReactNode } from 'react';
import { TEST_MODEL, Welcome, type Front } from './Welcome.tsx';

/** The first screen shows before the wallet has loaded, and the app takes it over in place. If the app drew its own, the box would be a new
 * one, and somebody already typing in it would lose their cursor. */
export function Shell({ early, app }: { early: Front | null; app?: (show: (front: Front | null) => void) => ReactNode }) {
  const [shown, show] = useState<Front | null>(), front = shown === undefined ? early : shown;
  // Kept, so that changing the first screen doesn't draw the app again, which would set the first screen, and so on.
  const body = useMemo(() => app?.(show), [app]);
  return <>{front && <>{front.test && <p className="strip">{TEST_MODEL}</p>}<Welcome {...front} /></>}{body}</>;
}

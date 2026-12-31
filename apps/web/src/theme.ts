// Light unless someone chose dark here. The system setting is left out of it on purpose.
import { useSyncExternalStore } from 'react';

const KEY = 'outis/theme', root = document.documentElement, listeners = new Set<() => void>();
const show = (dark: boolean) => { if (dark) root.dataset.theme = 'dark'; else delete root.dataset.theme; listeners.forEach((l) => l()); };
addEventListener('storage', (e) => { if (e.key === KEY) show(e.newValue === 'dark'); });
export const useDark = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => root.dataset.theme === 'dark');
export function setDark(dark: boolean) { if (dark) localStorage.setItem(KEY, 'dark'); else localStorage.removeItem(KEY); show(dark); }

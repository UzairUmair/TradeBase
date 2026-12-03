import { create } from 'zustand';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  message?: string;
  /** Marks feedback for an action that is only simulated in this phase. */
  simulated?: boolean;
}

interface UIState {
  drawerOpen: boolean;
  createSheetOpen: boolean;
  toasts: ToastItem[];
  openDrawer: () => void;
  closeDrawer: () => void;
  openCreateSheet: () => void;
  closeCreateSheet: () => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: number) => void;
}

let nextToastId = 1;

export const useUIStore = create<UIState>((set) => ({
  drawerOpen: false,
  createSheetOpen: false,
  toasts: [],
  openDrawer: () => set({ drawerOpen: true }),
  closeDrawer: () => set({ drawerOpen: false }),
  openCreateSheet: () => set({ createSheetOpen: true }),
  closeCreateSheet: () => set({ createSheetOpen: false }),
  // Two at most: older messages are dropped rather than stacked.
  pushToast: (toast) => set((s) => ({ toasts: [...s.toasts.slice(-1), { ...toast, id: nextToastId++ }] })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

type ToastInput = string | Omit<ToastItem, 'id' | 'tone'>;
const normalise = (tone: ToastTone, input: ToastInput): Omit<ToastItem, 'id'> =>
  typeof input === 'string' ? { tone, title: input } : { tone, ...input };

/** Imperative toast API, callable from anywhere (screens, stores, handlers). */
export const toast = {
  success: (input: ToastInput) => useUIStore.getState().pushToast(normalise('success', input)),
  info: (input: ToastInput) => useUIStore.getState().pushToast(normalise('info', input)),
  warning: (input: ToastInput) => useUIStore.getState().pushToast(normalise('warning', input)),
  error: (input: ToastInput) => useUIStore.getState().pushToast(normalise('error', input)),
  /** For print / share / export / call etc. that are not wired up in this phase. */
  simulated: (title: string, message?: string) =>
    useUIStore.getState().pushToast({ tone: 'info', title, message, simulated: true }),
};

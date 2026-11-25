import { create } from "zustand";

/**
 * Whether the current conversation has a deployment project to write into.
 *
 * The sidebar no longer offers project-less conversations: a session belongs to
 * one deployment project (dev/test/prod are separate). App keeps this in sync
 * with the selected project, and the composer refuses to submit while it is
 * false — the selector badge turns red at the same time, so the reason is
 * visible where the action is blocked.
 */
interface RexynBindingState {
  bound: boolean;
  setBound: (bound: boolean) => void;
}

export const useRexynBindingStore = create<RexynBindingState>((set) => ({
  // Default true so shells that never mount the Rexyn binding (remote control,
  // embedded share views) keep their existing sending behaviour.
  bound: true,
  setBound: (bound) => set({ bound }),
}));

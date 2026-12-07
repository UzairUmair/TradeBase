import { create } from 'zustand';
import { loadExperience, saveExperience, type Experience, type ExperiencePreferences } from '@/services/experienceService';

interface ExperienceState extends ExperiencePreferences {
  hydrate: () => Promise<void>;
  setExperience: (experience: Experience) => Promise<void>;
  dismissHint: (key: string) => Promise<void>;
}

// Serial persistence prevents a slower earlier selection overwriting a later one.
let writes: Promise<void> = Promise.resolve();
export const useExperienceStore = create<ExperienceState>((set, get) => {
  const update = (patch: Partial<ExperiencePreferences>) => {
    const task = writes.catch(() => undefined).then(async () => {
      const current = get();
      const next = { experience: current.experience, dismissedHints: current.dismissedHints, ...patch };
      await saveExperience(next);
      set(next);
    });
    writes = task;
    return task;
  };
  return {
    experience: 'simple', dismissedHints: [],
    hydrate: async () => { await writes.catch(() => undefined); set(await loadExperience()); },
    setExperience: experience => update({ experience }),
    dismissHint: key => update({ dismissedHints: [...new Set([...get().dismissedHints, key])] }),
  };
});

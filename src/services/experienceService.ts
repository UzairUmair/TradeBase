import { inReadTransaction, inWriteTransaction } from '@/database/client';

export type Experience = 'simple' | 'advanced';
export interface ExperiencePreferences { experience: Experience; dismissedHints: string[] }
const KEY = 'app_experience_v2';

export function validateExperience(value: unknown): ExperiencePreferences {
  if (!value || typeof value !== 'object') throw new Error('Invalid app experience.');
  const input = value as ExperiencePreferences;
  if (!['simple', 'advanced'].includes(input.experience) || !Array.isArray(input.dismissedHints) || input.dismissedHints.some(key => typeof key !== 'string' || key.length > 160)) throw new Error('Invalid app experience.');
  return { experience: input.experience, dismissedHints: [...new Set(input.dismissedHints)] };
}

export async function loadExperience(): Promise<ExperiencePreferences> {
  return inReadTransaction(async db => {
    const row = await db.getFirstAsync<{ value: string }>('SELECT value_json AS value FROM app_settings WHERE business_id IS NULL AND key=? ORDER BY rowid DESC LIMIT 1', KEY);
    return row ? validateExperience(JSON.parse(row.value)) : { experience: 'simple', dismissedHints: [] };
  });
}

export async function saveExperience(input: ExperiencePreferences): Promise<void> {
  const value = JSON.stringify(validateExperience(input));
  await inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const result = await tx.runAsync('UPDATE app_settings SET value_json=?,updated_at=? WHERE business_id IS NULL AND key=?', value, now, KEY);
    if (!result.changes) await tx.runAsync('INSERT INTO app_settings (key,business_id,value_json,updated_at) VALUES (?,NULL,?,?)', KEY, value, now);
  });
}

import { inReadTransaction, inWriteTransaction } from '@/database/client';
import type { DateFormatKey, LanguageCode } from '@/types';

export interface LocalPreferences { language: LanguageCode; dateFormat: DateFormatKey; decimals: 0 | 2; hideAmounts: boolean }
export const defaultPreferences: LocalPreferences = { language: 'en', dateFormat: 'DD MMM YYYY', decimals: 0, hideAmounts: false };

function validate(value: unknown): LocalPreferences {
  if (!value || typeof value !== 'object') throw new Error('Invalid local preferences.');
  const v = value as LocalPreferences;
  if (!['en', 'ur'].includes(v.language) || !['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].includes(v.dateFormat) || ![0, 2].includes(v.decimals) || typeof v.hideAmounts !== 'boolean') throw new Error('Invalid local preferences.');
  return { language: v.language, dateFormat: v.dateFormat, decimals: v.decimals, hideAmounts: v.hideAmounts };
}

export async function loadPreferences(): Promise<LocalPreferences> {
  return inReadTransaction(async db => {
    const row = await db.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM app_settings WHERE business_id IS NULL AND key='display_preferences' ORDER BY rowid DESC LIMIT 1");
    return row ? validate(JSON.parse(row.value)) : { ...defaultPreferences };
  });
}

export async function savePreferences(input: LocalPreferences): Promise<void> {
  const value = JSON.stringify(validate(input));
  await inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const updated = await tx.runAsync("UPDATE app_settings SET value_json=?,updated_at=? WHERE business_id IS NULL AND key='display_preferences'", value, now);
    if (!updated.changes) await tx.runAsync("INSERT INTO app_settings (key,business_id,value_json,updated_at) VALUES ('display_preferences',NULL,?,?)", value, now);
  });
}

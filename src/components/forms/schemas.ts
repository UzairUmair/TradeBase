import { z } from 'zod';

/**
 * Shared zod building blocks for prototype forms. Error messages are
 * translation keys in the `common` namespace so they localise automatically.
 */
export const requiredText = (max = 120) =>
  z.string().trim().min(1, 'validation.required').max(max, 'validation.tooLong');

export const optionalText = (max = 500) => z.string().trim().max(max, 'validation.tooLong');

/** Pakistani mobile/landline in local or +92 form; spaces and dashes allowed. */
export const phonePK = z
  .string()
  .trim()
  .regex(/^(\+92|0)?[\s-]?\d{2,3}[\s-]?\d{7,8}$/, 'validation.invalidPhone');

export const optionalPhonePK = z.union([z.literal(''), phonePK]);

export const email = z.string().trim().email('validation.invalidEmail');
export const optionalEmail = z.union([z.literal(''), email]);

export const positiveAmount = z.number({ error: 'validation.positive' }).positive('validation.positive');
export const nonNegativeAmount = z.number({ error: 'validation.positive' }).min(0, 'validation.positive');

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.required');

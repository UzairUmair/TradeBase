import * as Crypto from 'expo-crypto';

/** Stable globally unique IDs generated locally, with no server dependency. */
export const newUuid = (): string => Crypto.randomUUID();

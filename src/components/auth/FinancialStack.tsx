import { Stack } from 'expo-router';

/** Each financial directory is one protected node in the root navigator. */
export default function FinancialStack() {
  return <Stack screenOptions={{ headerShown: false }} />;
}

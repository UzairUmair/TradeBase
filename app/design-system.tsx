import { Redirect } from 'expo-router';
import { WorkspaceScreen } from '@/components/workspace/WorkspaceScreen';
export default function Screen(){
  if (!__DEV__ || process.env.EXPO_PUBLIC_ISOLATED_DEMO !== 'true') return <Redirect href="/" />;
  return <WorkspaceScreen page='design'/>;
}

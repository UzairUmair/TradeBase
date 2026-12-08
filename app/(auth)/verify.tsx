import { Redirect } from 'expo-router';

// Historical verification links must never become a registration access gate.
export default function Verify() { return <Redirect href="/" />; }

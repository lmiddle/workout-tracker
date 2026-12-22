import { useRoute } from './router';
import { DialogHost } from './components/dialogs';
import ProgramsScreen from './screens/ProgramsScreen';
import ProgramEditorScreen from './screens/ProgramEditorScreen';
import ExerciseEditorScreen from './screens/ExerciseEditorScreen';
import SettingsScreen from './screens/SettingsScreen';
import WorkoutScreen from './screens/WorkoutScreen';
import CalendarScreen from './screens/CalendarScreen';
import ReportsScreen from './screens/ReportsScreen';
import SessionDetailScreen from './screens/SessionDetailScreen';

export default function App() {
  return (
    <>
      <Screen />
      <DialogHost />
    </>
  );
}

function Screen() {
  const route = useRoute();
  switch (route.name) {
    case 'program':
      return <ProgramEditorScreen key={route.programId} programId={route.programId} />;
    case 'exercise':
      return (
        <ExerciseEditorScreen
          key={`${route.programId}/${route.exerciseId}`}
          programId={route.programId}
          exerciseId={route.exerciseId}
        />
      );
    case 'workout':
      return <WorkoutScreen key={route.sessionId} sessionId={route.sessionId} />;
    case 'calendar':
      return <CalendarScreen />;
    case 'reports':
      return <ReportsScreen />;
    case 'session':
      return <SessionDetailScreen key={route.sessionId} sessionId={route.sessionId} />;
    case 'settings':
      return <SettingsScreen />;
    default:
      return <ProgramsScreen />;
  }
}

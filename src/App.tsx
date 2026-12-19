import { useRoute } from './router';
import ProgramsScreen from './screens/ProgramsScreen';
import ProgramEditorScreen from './screens/ProgramEditorScreen';
import ExerciseEditorScreen from './screens/ExerciseEditorScreen';
import SettingsScreen from './screens/SettingsScreen';
import WorkoutScreen from './screens/WorkoutScreen';

export default function App() {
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
    case 'settings':
      return <SettingsScreen />;
    default:
      return <ProgramsScreen />;
  }
}

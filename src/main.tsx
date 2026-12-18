import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {initFirebaseAnalytics} from './lib/firebase.ts';
import './index.css';

void initFirebaseAnalytics();

createRoot(document.getElementById('root')!).render(<App />);

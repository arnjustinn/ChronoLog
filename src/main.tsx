import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initButtonInteractions} from './lib/buttonInteractions.ts';

initButtonInteractions();

createRoot(document.getElementById('root')!).render(<App />);

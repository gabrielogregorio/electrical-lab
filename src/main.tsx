import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(<App />);

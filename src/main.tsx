import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import { createRoot } from 'react-dom/client';
import { asLanguage, language, setLanguage } from './i18n';
import { loadRecords, record } from './storage';
import './styles/app.css';

await loadRecords();
setLanguage(asLanguage(record('language')) ?? (navigator.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en'));
document.documentElement.lang = language();

// Only now: menus and catalogues read their texts while they load.
const { App } = await import('./ui/App');
createRoot(document.getElementById('root')!).render(<App />);

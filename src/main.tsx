import { initSentry } from './lib/sentry';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Initialize Sentry before React renders — catches errors during mount
initSentry();

createRoot(document.getElementById('root')!).render(<App />);

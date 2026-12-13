import React from 'react';
import ReactDOM from 'react-dom/client';
import { AppProvider } from './store';
import App from './App';
import './styles.css';
import './glance.css';
document.body.dataset.surface = new URLSearchParams(location.search).get('surface') || 'main';
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><AppProvider><App /></AppProvider></React.StrictMode>);

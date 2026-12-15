import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AdminWeb from './AdminWeb';
import '../index.css';
import { installErrorReporter } from '../api/errorReporter';

installErrorReporter();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminWeb />
  </StrictMode>,
);

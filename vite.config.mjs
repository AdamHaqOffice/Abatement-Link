import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Use React's automatic JSX runtime rather than relying on a global React.
export default defineConfig({
  plugins: [react()],
});

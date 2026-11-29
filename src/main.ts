import { mount } from 'svelte';
import '@fontsource-variable/inter';
import '@fontsource-variable/geist-mono';
import './index.css';
import App from './App.svelte';

const app = mount(App, {
  target: document.getElementById('app')!,
  renderer: undefined,
});

export default app;

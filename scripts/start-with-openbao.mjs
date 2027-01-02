import { loadOpenBaoSecrets } from './openbao-loader.mjs';

await loadOpenBaoSecrets();
await import('../server.js');

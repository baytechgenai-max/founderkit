import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Keep in step with scripts/sdk-treeshake-smoke.mjs.
const SDK_WITHOUT_SIDE_EFFECTS = /node_modules\/@modelcontextprotocol\/(client|core)\//;

// MCP Apps hosts render one sandboxed HTML resource, so JS and CSS are inlined into app.html.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // Everything is inlined into one file, so there is no <link rel="modulepreload"> for the
    // polyfill to serve; it would only add about 1 KB of dead code.
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: 'app.html',
      // The MCP SDK packages do not declare `sideEffects: false`, so every module the
      // ext-apps App reaches through their index is kept whole, unused OAuth error classes
      // and validator providers included. Their modules have no side effects the view
      // relies on; marking them side-effect free drops about 7 KB (2 KB gzip).
      // `scripts/sdk-treeshake-smoke.mjs` checks the App <-> AppBridge handshake, tool
      // calls and error mapping with and without this option; rerun it after an SDK upgrade.
      treeshake: { moduleSideEffects: (id: string) => !SDK_WITHOUT_SIDE_EFFECTS.test(id) },
    },
  },
});

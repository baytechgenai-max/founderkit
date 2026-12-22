/** The one Vite flag the view reads: dev builds and vitest are true, the production bundle is false. */
interface ImportMetaEnv {
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

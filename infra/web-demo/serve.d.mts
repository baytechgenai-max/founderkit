// Types for serve.mjs, used by backend/test/web-demo.test.ts.
import type { Server } from 'node:http';
export declare const DIST: string;
export declare const SITE_HEADERS: Record<string, string>;
export declare function resolveFile(dir: string, urlPath: string | undefined): string | null;
export declare function serveDemo(options?: { dir?: string; port?: number }): Promise<Server>;

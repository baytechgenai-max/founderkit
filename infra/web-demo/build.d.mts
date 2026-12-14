// Types for build.mjs, used by backend/test/web-demo.test.ts.
export declare const LEAK_PATTERNS: Array<[string, RegExp]>;
export declare function scanForLeaks(files: Record<string, string>): Array<{ file: string; name: string; sample: string }>;
export declare function bundleHost(): Promise<string>;
export declare function buildWebDemo(outDir?: string): Promise<{ outDir: string; files: string[]; bytes: Record<string, number> }>;
export declare const HEADERS: string;
export declare const PAGE: string;

// Types for fs.js, used by backend/test/web-demo.test.ts.
export declare function resetDemoFiles(dir?: string): void;
export declare const promises: {
  readFile(p: string, enc?: string): Promise<string>;
  writeFile(p: string, data: string, opts?: { flag?: string; mode?: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  link(from: string, to: string): Promise<void>;
  rm(p: string, opts?: { force?: boolean }): Promise<void>;
  mkdir(p: string, opts?: unknown): Promise<void>;
};

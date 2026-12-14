// Types for crypto.js, used by backend/test/web-demo.test.ts.
export declare function sha256(bytes: Uint8Array): Uint8Array;
export declare function createHash(algorithm: 'sha256'): { update(data: string | Uint8Array): ReturnType<typeof createHash>; digest(encoding: 'hex' | 'base64' | 'base64url'): string };
export declare function randomUUID(): string;

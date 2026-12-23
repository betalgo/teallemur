// Minimal declarations for the Node.js built-ins this project uses. The
// project has no dependency on @types/node; extend this file when code needs
// another built-in.

interface NodeBuffer extends Uint8Array {
  equals(other: Uint8Array): boolean;
  toString(encoding?: string): string;
}

declare var process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode: number | undefined;
  execPath: string;
  platform: string;
  cwd(): string;
  exit(code: number): never;
  once(signal: 'SIGINT' | 'SIGTERM', listener: () => void): void;
  removeListener(signal: 'SIGINT' | 'SIGTERM', listener: () => void): void;
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
};

interface ImportMeta {
  readonly dirname: string;
  readonly filename: string;
}

declare module 'node:fs' {
  interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  }
  interface Stats {
    isDirectory(): boolean;
    isFile(): boolean;
    size: number;
  }
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readFileSync(path: string): NodeBuffer;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function appendFileSync(path: string, data: string): void;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function readdirSync(path: string): string[];
  export function symlinkSync(target: string, path: string, type: 'file' | 'junction'): void;
  export function statSync(path: string): Stats;
  /** The entry itself: a link is neither a file nor a directory. */
  export function lstatSync(path: string, options: { throwIfNoEntry: false }): Stats | undefined;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number }): void;
  export function copyFileSync(from: string, to: string): void;
  export function cpSync(from: string, to: string, options?: { recursive?: boolean }): void;
  export function realpathSync(path: string): string;
}

declare module 'node:path' {
  export const sep: string;
  export const delimiter: string;
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function relative(from: string, to: string): string;
  export function dirname(path: string): string;
  export function basename(path: string, ext?: string): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
  export function pathToFileURL(path: string): URL;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:child_process' {
  interface ExecOptions {
    encoding: 'utf8';
    cwd?: string;
    stdio?: ('ignore' | 'pipe' | 'inherit')[];
    maxBuffer?: number;
  }
  interface ExecBufferOptions {
    encoding: 'buffer';
    stdio?: ('ignore' | 'pipe' | 'inherit')[];
    maxBuffer?: number;
  }
  interface SpawnResult {
    status: number | null;
    stdout: string;
    stderr: string;
  }
  export function execFileSync(file: string, args: string[], options: ExecOptions): string;
  export function execFileSync(file: string, args: string[], options: ExecBufferOptions): NodeBuffer;
  interface ChildProcess {
    exitCode: number | null;
    kill(): boolean;
    on(event: 'exit', listener: () => void): void;
    on(event: 'error', listener: (error: Error) => void): void;
  }
  export function spawn(file: string, args: string[], options: { stdio: 'ignore' }): ChildProcess;
  export function spawnSync(file: string, args: string[], options: ExecOptions): SpawnResult;
}

declare module 'node:test' {
  type Fn = () => void | Promise<void>;
  export function test(name: string, fn: Fn): void;
  export function describe(name: string, fn: () => void): void;
  export function before(fn: Fn): void;
  export function after(fn: Fn): void;
}

declare module 'node:assert/strict' {
  interface Assert {
    (value: unknown, message?: string): asserts value;
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    match(value: string, pattern: RegExp, message?: string): void;
    doesNotMatch(value: string, pattern: RegExp, message?: string): void;
    throws(fn: () => unknown, message?: string): void;
  }
  const assert: Assert;
  export default assert;
}

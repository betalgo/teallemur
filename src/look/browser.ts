// Drives a Chrome, Edge or Chromium that is already on this machine, over the
// DevTools protocol and Node's own WebSocket, so taking pictures needs no
// dependency. The browser gets a profile of its own, no window and no network.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { COMMAND } from '../product.ts';

/** Names a browser to use instead of the first one found. */
export const BROWSER_VARIABLE = 'CHROME_PATH';

/** Where the browsers this can drive are installed, in the order they are tried. */
export function browserPaths(platform: string, env: Record<string, string | undefined>): string[] {
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((r): r is string => !!r);
    return ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'Chromium\\Application\\chrome.exe'].flatMap((p) => roots.map((r) => `${r}\\${p}`));
  }
  if (platform === 'darwin') return ['Google Chrome', 'Microsoft Edge', 'Chromium'].flatMap((n) => ['/Applications', `${env.HOME ?? ''}/Applications`].map((r) => `${r}/${n}.app/Contents/MacOS/${n}`));
  const folders = (env.PATH ?? '').split(delimiter).filter(Boolean);
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((n) => folders.map((f) => `${f}/${n}`));
}

export function findBrowser(): string | null {
  const named = process.env[BROWSER_VARIABLE];
  if (named) return existsSync(named) ? named : null;
  return browserPaths(process.platform, process.env).find((p) => existsSync(p)) ?? null;
}

/** Removes a folder this made in the system's temporary folder. One that can't be removed yet is left to the system. */
export function removeTemporary(folder: string): void {
  try {
    // Windows lets go of a browser's files a moment after it ends.
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* Not worth hiding the result, or the error, of what was done. */
  }
}

type Reply = { [key: string]: unknown };
interface Message {
  id?: number;
  result?: Reply;
  error?: { message: string };
  method?: string;
  params?: Reply;
  sessionId?: string;
}

const WAIT = 20_000;

function inTime<T>(work: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(`the browser took longer than ${WAIT / 1000} seconds to ${what}`)), WAIT);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export class Browser {
  private last = 0;
  private readonly waiting = new Map<number, { done: (r: Reply) => void; fail: (e: Error) => void }>();
  private readonly tabs = new Map<string, Tab>();
  private readonly socket: WebSocket;
  private readonly stop: () => Promise<void>;

  private constructor(socket: WebSocket, stop: () => Promise<void>) {
    this.socket = socket;
    this.stop = stop;
    socket.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data)) as Message;
      if (m.id === undefined) {
        this.tabs.get(m.sessionId ?? '')?.heard(m.method ?? '', m.params ?? {});
        return;
      }
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.fail(new Error(m.error.message));
      else w?.done(m.result ?? {});
    });
  }

  static async open(path: string): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), `${COMMAND}-look-`));
    const child = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--force-color-profile=srgb', '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank'], { stdio: 'ignore' });
    const gone = new Promise<void>((done) => child.on('exit', () => done()));
    let failed: Error | null = null;
    child.on('error', (e) => (failed = e));
    const stop = async (): Promise<void> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([gone, new Promise((r) => (timer = setTimeout(r, 3000)))]);
      clearTimeout(timer);
      child.kill();
      removeTemporary(profile);
    };
    try {
      const note = join(profile, 'DevToolsActivePort');
      const address = await inTime(
        (async () => {
          for (;;) {
            if (failed) throw failed;
            if (child.exitCode !== null) throw new Error(`the browser at ${path} ended before it could be used`);
            const [port, at] = existsSync(note) ? readFileSync(note, 'utf8').split('\n') : [];
            if (port && at) return `ws://127.0.0.1:${port}${at}`;
            await new Promise((r) => setTimeout(r, 50));
          }
        })(),
        'start',
      );
      const socket = new WebSocket(address);
      await inTime(new Promise<void>((done, fail) => {
        socket.addEventListener('open', () => done());
        socket.addEventListener('error', () => fail(new Error('the browser refused the connection')));
      }), 'answer');
      return new Browser(socket, stop);
    } catch (e) {
      child.kill();
      await stop();
      throw e;
    }
  }

  send(method: string, params: Reply = {}, sessionId?: string): Promise<Reply> {
    const id = ++this.last;
    return inTime(
      new Promise<Reply>((done, fail) => {
        this.waiting.set(id, { done, fail });
        this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      }),
      `do ${method}`,
    );
  }

  async tab(): Promise<Tab> {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = new Tab(this, String(sessionId));
    this.tabs.set(String(sessionId), tab);
    await tab.send('Page.enable');
    await tab.send('Page.setLifecycleEventsEnabled', { enabled: true });
    // What moves by a script shows its still, so a picture is the same every time.
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    return tab;
  }

  async close(): Promise<void> {
    // It ends by itself when asked to; stop() makes sure.
    await this.send('Browser.close').catch(() => undefined);
    await this.stop();
  }
}

export class Tab {
  private readonly browser: Browser;
  private readonly session: string;
  /** The page being opened, by the browser's own name for that load: a late signal of another one can't be taken for it. */
  private readonly loaded = new Set<string>();
  private arrived: () => void = () => undefined;

  constructor(browser: Browser, session: string) {
    this.browser = browser;
    this.session = session;
  }

  send(method: string, params: Reply = {}): Promise<Reply> {
    return this.browser.send(method, params, this.session);
  }

  heard(event: string, params: Reply): void {
    if (event !== 'Page.lifecycleEvent' || params.name !== 'load') return;
    this.loaded.add(String(params.loaderId));
    this.arrived();
  }

  async open(url: string, width: number, height: number): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const { errorText, loaderId } = await this.send('Page.navigate', { url });
    if (errorText) throw new Error(`${url}: ${String(errorText)}`);
    await inTime(
      new Promise<void>((done) => {
        this.arrived = () => {
          if (this.loaded.has(String(loaderId))) done();
        };
        this.arrived();
      }),
      `load ${url}`,
    );
    this.loaded.clear();
  }

  /** Runs one of this tool's own functions in the page and returns what it returns. */
  async run<T>(fn: (...args: never[]) => T | Promise<T>, ...args: unknown[]): Promise<T> {
    const r = await this.send('Runtime.evaluate', { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
    const problem = r.exceptionDetails as { exception?: { description?: string }; text?: string } | undefined;
    if (problem) throw new Error(problem.exception?.description ?? problem.text ?? 'a script in the page failed');
    return (r.result as { value: T }).value;
  }

  /** The page from its top, as wide as its window and as tall as asked. */
  async picture(width: number, height: number): Promise<Uint8Array> {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    return Uint8Array.from(atob(String(data)), (c) => c.charCodeAt(0));
  }
}

import { newQuickJSWASMModuleFromVariant, type QuickJSDeferredPromise, type QuickJSSyncVariant, type QuickJSWASMModule } from 'quickjs-emscripten-core';
import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';

/**
 * Code Mode (modelul Cloudflare `@cloudflare/codemode`, cu executorul nostru): modelul scrie un singur bloc de cod
 * care apelează uneltele ca funcții tipizate, iar codul rulează aici, într-un QuickJS (WASM) izolat.
 * În sandbox nu există rețea, fișiere, `process`, `require` sau timere: doar namespace-ul cu unelte, `console.log`
 * și JSON. Fiecare apel de unealtă trece prin host, unde se verifică permisiunile.
 * Contractul e cel al `Executor` din @cloudflare/codemode: nu aruncă, întoarce `{ result, error?, logs }`.
 */
export type Fns = Record<string, (args: unknown) => Promise<unknown>>;
export type ExecuteResult = { result: unknown; error?: string; logs: string[] };

export const LIMITS = { memoryBytes: 32 * 1024 * 1024, cpuMs: 1_000, wallMs: 30_000, calls: 8, logChars: 4_000 };

let module: Promise<QuickJSWASMModule> | undefined;
// Tipurile pachetului sunt scrise pentru CommonJS; la rulare (ESM) importul implicit e chiar varianta.
const VARIANT = ((RELEASE_SYNC as { default?: unknown }).default ?? RELEASE_SYNC) as unknown as QuickJSSyncVariant;
const quickjs = () => (module ??= newQuickJSWASMModuleFromVariant(VARIANT));

/** Modelul scrie fie corpul unei funcții async, fie o funcție săgeată întreagă; le aducem la aceeași formă. */
export function normalizeCode(code: string): string {
  const src = code.trim().replace(/^```(?:[a-z]*)\n?|```$/gi, '').trim();
  if (/^async\s*(\(\s*\)|function\b)/.test(src) && /}\s*;?$/.test(src)) return `(${src.replace(/;\s*$/, '')})()`;
  return `(async () => {\n'use strict';\n${src}\n})()`;
}

export async function execute(code: string, namespace: string, fns: Fns, limits = LIMITS): Promise<ExecuteResult> {
  const logs: string[] = [];
  let logged = 0;
  const qjs = await quickjs();
  const runtime = qjs.newRuntime();
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(512 * 1024);
  const ctx = runtime.newContext();
  let calls = 0;
  // Promisiunile de la host ținute în viață până se termină codul (altfel QuickJS le-ar elibera prea devreme).
  const pending = new Set<Promise<void>>();
  const deferreds = new Set<QuickJSDeferredPromise>();
  // Limita de CPU se socotește pe fiecare bucată de execuție, nu pe timpul cât așteaptă uneltele.
  let slice = Date.now();
  const runJobs = () => {
    slice = Date.now();
    runtime.executePendingJobs();
  };
  runtime.setInterruptHandler(() => Date.now() - slice > limits.cpuMs);
  try {
    const call = ctx.newFunction('__call', (nameH, argsH) => {
      const name = ctx.getString(nameH);
      const json = ctx.getString(argsH);
      const deferred = ctx.newPromise();
      deferreds.add(deferred);
      const fn = Object.hasOwn(fns, name) ? fns[name] : undefined;
      const run = async () => {
        if (!fn) throw new Error(`Nu există funcția ${namespace}.${name}.`);
        if (++calls > limits.calls) throw new Error(`Prea multe apeluri într-un singur bloc (maximum ${limits.calls}).`);
        return JSON.stringify((await fn(JSON.parse(json))) ?? null);
      };
      const p = run().then(
        (out) => {
          if (!deferred.alive) return;
          const h = ctx.newString(out);
          deferred.resolve(h);
          h.dispose();
        },
        (err: unknown) => {
          if (!deferred.alive) return;
          const h = ctx.newError((err as Error)?.message ?? String(err));
          deferred.reject(h);
          h.dispose();
        },
      );
      const tracked = p.finally(() => {
        pending.delete(tracked);
        if (runtime.alive) runJobs();
      });
      pending.add(tracked);
      return deferred.handle;
    });
    ctx.setProp(ctx.global, '__call', call);
    call.dispose();
    const log = ctx.newFunction('__log', (h) => {
      const line = ctx.getString(h);
      if (logged < limits.logChars) logs.push(line.slice(0, limits.logChars - logged));
      logged += line.length;
    });
    ctx.setProp(ctx.global, '__log', log);
    log.dispose();

    const names = JSON.stringify(Object.keys(fns));
    const prelude = `(() => {
      const call = globalThis.__call, log = globalThis.__log;
      delete globalThis.__call; delete globalThis.__log;
      const ns = {};
      for (const n of ${names}) ns[n] = (a) => call(n, JSON.stringify(a === undefined ? {} : a)).then(JSON.parse);
      globalThis.${namespace} = Object.freeze(ns);
      globalThis.console = Object.freeze({ log: (...a) => log(a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)).join(' ')) });
    })()`;

    ctx.unwrapResult(ctx.evalCode(prelude)).dispose();

    slice = Date.now();
    const started = ctx.evalCode(normalizeCode(code), 'agent.js');
    if (started.error) {
      const err = ctx.dump(started.error);
      started.error.dispose();
      return { result: null, error: describe(err), logs };
    }
    const promise = started.value;
    const settled = ctx.resolvePromise(promise);
    promise.dispose();
    runJobs();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((r) => (timer = setTimeout(() => r('timeout'), limits.wallMs)));
    const out = await Promise.race([settled, timeout]);
    clearTimeout(timer);
    if (out === 'timeout') return { result: null, error: `Codul a depășit ${limits.wallMs / 1000} s.`, logs };
    if (out.error) {
      const err = ctx.dump(out.error);
      out.error.dispose();
      return { result: null, error: describe(err), logs };
    }
    const result = ctx.dump(out.value);
    out.value.dispose();
    return { result: result === undefined ? null : result, logs };
  } catch (err) {
    return { result: null, error: (err as Error).message, logs };
  } finally {
    // Apelurile încă în zbor nu mai pot atinge contextul (deferred.alive devine false la dispose).
    try {
      for (const d of deferreds) if (d.alive) d.dispose();
      ctx.dispose();
      runtime.dispose();
    } catch {
      /* contextul are încă referințe vii: îl lăsăm garbage collectorului */
    }
  }
}

function describe(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const e = err as { name?: string; message?: string };
    return `${e.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e.message}`;
  }
  return String(err);
}

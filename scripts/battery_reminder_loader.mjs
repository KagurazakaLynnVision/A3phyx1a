import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const STUBS = new Map([
  ['react', 'export function useEffect() {} export function useState(v) { return [v, () => {}]; }'],
  ['@tauri-apps/api/core', 'export async function invoke() { throw new Error("mock invoke"); }'],
  ['lucide-react', 'export function Volume2() { return null; }'],
]);

export async function resolve(specifier, context, nextResolve) {
  if (STUBS.has(specifier)) {
    return { url: `mock:${specifier}`, shortCircuit: true };
  }
  if (specifier === '../lib/tauriBridge') {
    return { url: 'mock:tauriBridge', shortCircuit: true };
  }
  if (specifier === '../data/mouseBattery') {
    return nextResolve('../data/mouseBattery.ts', context);
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('mock:')) {
    const key = url.slice(5);
    if (key === 'tauriBridge') {
      return {
        format: 'module',
        source: 'export function isTauri() { return Boolean(globalThis.__MOCK_TAURI__); }',
        shortCircuit: true,
      };
    }
    return { format: 'module', source: STUBS.get(key), shortCircuit: true };
  }
  if (url.endsWith('/src/components/BatteryReminder.tsx')) {
    const raw = await readFile(fileURLToPath(url), 'utf8');
    // Strip the JSX return block so Node's native TS type-stripping can execute exported functions offline.
    const idx = raw.indexOf('  return <div');
    const source = idx >= 0 ? `${raw.slice(0, idx)}  return null;\n}\n` : raw;
    return { format: 'module-typescript', source, shortCircuit: true };
  }
  return nextLoad(url, context);
}

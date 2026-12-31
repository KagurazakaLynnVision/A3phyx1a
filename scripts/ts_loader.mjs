import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve as resolvePath, dirname } from 'node:path';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
    const baseDir = dirname(fileURLToPath(context.parentURL));
    const candidate = resolvePath(baseDir, specifier);
    const tries = [
      candidate,
      candidate + '.ts',
      candidate + '.js',
      resolvePath(candidate, 'index.ts'),
      resolvePath(candidate, 'index.js'),
    ];
    for (const target of tries) {
      if (existsSync(target) && statSync(target).isFile()) {
        return nextResolve(pathToFileURL(target).href, context);
      }
    }
  }
  return nextResolve(specifier, context);
}

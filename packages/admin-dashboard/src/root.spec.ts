import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { compile } from 'tailwindcss';
import { expect, it } from 'vitest';

it('binds dark field utilities to the panel theme rather than the system preference', async () => {
  const stylesheet = readFileSync(new URL('./root.css', import.meta.url), 'utf8');
  // Compile the dashboard theme without the unrelated animation and typography dependencies.
  const theme = stylesheet.replace(/^@(import|plugin)\s+[^;]+;/gm, '');
  const compiler = await compile(`${theme}\n@tailwind utilities;`);
  const css = compiler.build(['dark:bg-card', 'dark:text-foreground']);

  expect(css).toContain('.dark\\:bg-card');
  expect(css).toContain('.dark\\:text-foreground');
  expect(css).toContain(':where(.dark, .dark *)');
  expect(css).not.toContain('prefers-color-scheme');
});

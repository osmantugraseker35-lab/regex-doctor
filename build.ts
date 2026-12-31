import { copyFileSync, mkdirSync } from 'node:fs';
import { type BuildOptions, build, context } from 'esbuild';

const options: BuildOptions = {
  entryPoints: ['web/sayfa.ts', 'web/isci.ts', 'web/yaris.ts', 'web/sayfa.css'],
  outdir: 'dist-sayfa',
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2023',
  loader: { '.woff2': 'file' },
};

const pages = () => {
  mkdirSync('dist-sayfa/en', { recursive: true });
  copyFileSync('web/index.html', 'dist-sayfa/index.html');
  copyFileSync('web/en.html', 'dist-sayfa/en/index.html');
};

if (process.argv.includes('--izle')) {
  const { serve } = await context({ ...options, minify: false });
  await build(options);
  pages();
  const { port } = await serve({ servedir: 'dist-sayfa', port: 5199, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
} else {
  await build(options);
  pages();
}

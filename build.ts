import { copyFileSync } from 'node:fs';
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

if (process.argv.includes('--izle')) {
  const { serve } = await context({ ...options, minify: false });
  await build(options);
  copyFileSync('web/index.html', 'dist-sayfa/index.html');
  const { port } = await serve({ servedir: 'dist-sayfa', port: 5199, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
} else {
  await build(options);
  copyFileSync('web/index.html', 'dist-sayfa/index.html');
}

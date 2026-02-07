import esbuild from 'esbuild';

const build = async () => {
  await esbuild.build({
    entryPoints: ['src/main.ts'],
    bundle: true,
    external: ['obsidian', 'express', 'cors', 'body-parser'],
    format: 'cjs',
    target: 'es2018',
    outfile: 'dist/main.js',
    platform: 'node',
  });
  console.log('Build complete!');
};

build().catch(() => process.exit(1));
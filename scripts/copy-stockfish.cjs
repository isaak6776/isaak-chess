const fs = require('node:fs');
const path = require('node:path');

const sourceDirectory = path.resolve(__dirname, '../node_modules/stockfish/bin');
const targetDirectory = path.resolve(__dirname, '../public/engine');
const files = [
  'stockfish-19.js',
  'stockfish-19.wasm',
  'stockfish-19-single.js',
  'stockfish-19-single.wasm',
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
];

fs.mkdirSync(targetDirectory, { recursive: true });

for (const file of files) {
  fs.copyFileSync(path.join(sourceDirectory, file), path.join(targetDirectory, file));
}

// Publish the standalone browser PDF engine and its embedded fonts with the Host app.
const fs = require('node:fs');
const path = require('node:path');
const packageDir = path.dirname(require.resolve('pdfmake/package.json'));
const output = path.resolve(__dirname, '../dist/pdf-vendor');
fs.mkdirSync(output, {recursive: true});
for (const file of ['pdfmake.min.js', 'vfs_fonts.js']) {
  fs.copyFileSync(path.join(packageDir, 'build', file), path.join(output, file));
}
fs.copyFileSync(path.join(packageDir, 'LICENSE'), path.join(output, 'LICENSE-pdfmake.txt'));
fs.copyFileSync(path.resolve(__dirname, '../LICENSES/Roboto.txt'), path.join(output, 'LICENSE-Roboto.txt'));

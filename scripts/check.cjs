const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
for(const name of ['core.js','history-pdf.js','history-log.js','transport.js','app.js','communications.js','mode-b-client.js','reservation-flow.js','reservation-log.js','party-recommendations.js','reservation-quota.js','booking/app.js','party-ui.js','voice-commands.js','cut-alerts.js','table-alerts.js','app-updates.js','sw.js'])execFileSync(process.execPath,['--check',path.join(root,'dist',name)],{stdio:'inherit'});
const config=require('../dist/app-config.json');if(!config.path.endsWith('/hostBoardNextV1'))throw Error('Unexpected Firebase namespace');
for(const name of ['index.html','style.css','manifest.webmanifest','firebase-app-compat.js','firebase-database-compat.js'])if(!fs.existsSync(path.join(root,'dist',name)))throw Error('Missing '+name);
const release=require('../dist/version.json');
if(Object.keys(release).join()!=='version'||release.version!==require('../package.json').version)throw Error('Unexpected release metadata');
const html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8'),worker=fs.readFileSync(path.join(root,'dist/sw.js'),'utf8');if(!html.includes('name="app-version" content="'+release.version+'"')||!worker.includes("VERSION='"+release.version+"'"))throw Error('Build versions must match');for(const match of html.matchAll(/(?:src|href)="(\.\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g))if(!match[1].endsWith('?v='+release.version))throw Error('Asset missing current build version: '+match[1]);
console.log('Source and isolated Firebase configuration verified');


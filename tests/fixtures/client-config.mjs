import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Load the actual browser generator. Leave the initial state request pending.
const document={querySelector:()=>document,addEventListener(){}};
const ui=runInNewContext(readFileSync(new URL('../../web/team.js',import.meta.url),'utf8')+
  '\n({clientConfig,clients})',{document,window:document,location:{hash:''},fetch:()=>new Promise(()=>{})});
export const {clientConfig,clients}=ui;

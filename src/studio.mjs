import {readFile,realpath} from 'node:fs/promises';
import {join,extname} from 'node:path';

const mime={'.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml',
  '.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.webm':'video/webm','.mp4':'video/mp4','.webp':'image/webp'};
// Only installed public web assets, never a daemon path or a forwarded request.
export function studioAssets(root='/opt/open-design/apps/web/out'){
  return async function serve(req,res,previewOrigin){
    if(req.method!=='GET')return false;
    const path=req.url.split('?')[0];
    const shell=/^\/projects\/[a-zA-Z0-9_-]{1,100}(?:\/files\/[^?#]+)?$/.test(path);
    const bridge=path==='/studio-bridge.js';
    if(!shell&&!bridge&&(!/^\/(?:(?:_next\/static|fonts|images|agent-icons|editor-icons|model-icons)\/)?[a-zA-Z0-9_~@.()/-]+$/.test(path)
      ||path.slice(1).split('/').some(s=>!s||s.startsWith('.'))||!mime[extname(path)]
      ||(!path.startsWith('/_next/static/')&&['.css','.js'].includes(extname(path)))))return false;
    let body;
    try{
      if(shell){
        const page=await readFile(join(root,'index.html.pre-lan-shim'),'utf8');
        body=page.replace('<head>','<head><script src="/studio-bridge.js"></script>');
      }else if(bridge)body=await readFile(new URL('../web/studio-bridge.js',import.meta.url));
      else{
        const file=join(root,path);
        if(await realpath(file)!==file)return false;
        body=await readFile(file);
      }
    }catch(e){if(e.code==='ENOENT')return false;throw e;}
    if(shell){
      res.setHeader('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; frame-src 'self' blob: data:"+(previewOrigin?' '+previewOrigin+'/embed':'')+"; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
      res.setHeader('Content-Type','text/html; charset=utf-8');
    }else{
      res.setHeader('Access-Control-Allow-Origin','*');
      res.setHeader('Cache-Control',path.startsWith('/_next/static/')?'public,max-age=86400':'no-store');
      res.setHeader('Content-Type',mime[extname(path)]);
    }
    res.setHeader('X-Content-Type-Options','nosniff');
    res.end(body);return true;
  };
}

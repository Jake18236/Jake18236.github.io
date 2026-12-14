const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const publicRoot = path.join(root, 'public/generated');
exports.port = Number(process.env.PORT || 8000);
exports.bindaddress = process.env.HOST || '127.0.0.1';
exports.subprocesses = {network:1,simulator:1,validator:1,verifier:0,localartemis:0,remoteartemis:0,friends:0,chatdb:0,modlog:0,pm:0,battlesearch:0,datasearch:1};
if(process.env.CUSTOM_SERVER_LIGHTWEIGHT==='1'){exports.subprocesses.validator=0;exports.subprocesses.datasearch=0;}
exports.noguestsecurity = true;
exports.autosavereplays = false;
exports.reportjoins = true;
exports.watchconfig = false;
exports.startuphook = () => require(path.join(root,'src/replays.cjs')).install(Chat);
exports.serverid = 'friends';
exports.servername = 'Custom-Server';
exports.crashguard = true;
exports.consoleips = [];
exports.repl = false;
exports.ofemain = false;
exports.ofesockets = false;
exports.customhttpresponse = function(req, res) {
  // The fixed hosted client reads public sets/replays; teams remain browser-local.
  if(['https://custom-server-jl.sapphireigloo7.chatgpt.site','https://jake18236.github.io'].includes(req.headers.origin)){
    res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
    res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','ngrok-skip-browser-warning');
    if(req.method==='OPTIONS'){res.writeHead(204).end();return true;}
  }

  let url;
  try {url = new URL(req.url, 'http://localhost');} catch {res.writeHead(400).end();return true;}
  if (url.pathname === '/' && process.env.CUSTOM_SERVER_CLIENT_URL) {res.writeHead(302,{'Location':process.env.CUSTOM_SERVER_CLIENT_URL}).end();return true;}
  if (url.pathname === '/health') {res.writeHead(200, {'Content-Type':'application/json'}).end('{"ok":true}');return true;}
  if(/^\/replays\/[a-f0-9]{36}\.json$/.test(url.pathname)&&['GET','HEAD'].includes(req.method)){
    const replay=path.join(process.env.CUSTOM_SERVER_DATA_DIR||path.join(root,'Data'),url.pathname.slice(1));
    if(fs.existsSync(replay)){const stat=fs.statSync(replay);res.writeHead(200,{'Content-Type':'application/json','Content-Length':stat.size,'Cache-Control':'no-cache'});if(req.method==='HEAD')res.end();else fs.createReadStream(replay).pipe(res);return true;}
    const store=require(path.join(root,'src/lobby-store.cjs')).create();
    if(store){store.getReplay(path.basename(url.pathname,'.json')).then(value=>{
      if(!value){res.writeHead(404).end('Not found');return;}
      const data=JSON.stringify(value);res.writeHead(200,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data),'Cache-Control':'public,max-age=3600'});res.end(req.method==='HEAD'?undefined:data);
    }).catch(()=>res.writeHead(503,{'Content-Type':'text/plain','Retry-After':'5'}).end('Replay storage is temporarily unavailable.'));return true;}
  }
  if(require(path.join(root,'src/assets.cjs')).handle(req,res,url.pathname))return true;
  if (req.method !== 'GET' && req.method !== 'HEAD') {res.writeHead(405).end();return true;}
  let pathname;
  try {pathname = decodeURIComponent(url.pathname);} catch {res.writeHead(400).end();return true;}
  if (pathname.includes('\0') || pathname.includes('\\')) {res.writeHead(400).end();return true;}
  if (pathname === '/' || /^\/(?:teambuilder|lobby|battle-[a-z0-9-]+)\/?$/.test(pathname)) pathname = '/index.html';
  if (pathname === '/source') pathname = '/source.html';
  const file = path.resolve(publicRoot, '.' + pathname);
  if (!file.startsWith(publicRoot + path.sep)) {res.writeHead(403).end();return true;}
  let stat;
  try {stat = fs.statSync(file);} catch {res.writeHead(404).end('Not found');return true;}
  if (!stat.isFile()) {res.writeHead(404).end();return true;}
  const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.gif':'image/gif','.jpg':'image/jpeg','.ico':'image/x-icon','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.svg':'image/svg+xml'};
  let served=file,encoding='';
  if(/\bgzip\b/.test(req.headers['accept-encoding'] || '')&&fs.existsSync(file+'.gz')) {served=file+'.gz';encoding='gzip';}
  const etag='W/"'+stat.size+'-'+Math.trunc(stat.mtimeMs)+'-'+encoding+'"';
  if(req.headers['if-none-match']===etag){res.writeHead(304,{'ETag':etag,'Vary':'Accept-Encoding'}).end();return true;}
  const headers={'Content-Type':types[path.extname(file)] || 'application/octet-stream','Content-Length':encoding?fs.statSync(served).size:stat.size,'Cache-Control':/^[a-f0-9]{16}$/.test(url.searchParams.get('v')||'')?'public,max-age=31536000,immutable':/\.(?:png|gif|jpg|ico|woff2?|ttf|svg)$/.test(file)?'public,max-age=86400':'no-cache','X-Content-Type-Options':'nosniff','ETag':etag,'Vary':'Accept-Encoding'};
  if(encoding)headers['Content-Encoding']=encoding;
  res.writeHead(200,headers);
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(served).pipe(res);
  return true;
};

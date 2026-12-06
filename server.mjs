import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const FMHY_URL = 'https://github.com/fmhy/FMHY/wiki/Streaming';
const BLOCKED = new Set(['netflix.com','primevideo.com','amazon.com','disneyplus.com','hulu.com','max.com','hbomax.com','paramountplus.com','peacocktv.com','apple.com','tv.apple.com']);
const NON_VIDEO = /(^|\.)(reddit\.com|discord\.gg|discord\.com|telegram\.me|t\.me|github\.com|rentry\.co|youtube\.com|x\.com|twitter\.com|facebook\.com)$/i;
let cachedSources = { at: 0, items: [] };
let activeBrowser;

function send(res, status, data, type='application/json; charset=utf-8') {
  res.writeHead(status, {'content-type': type, 'access-control-allow-origin':'*'});
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}
function domainOf(u) { try { return new URL(u).hostname.replace(/^www\./,'').toLowerCase(); } catch { return ''; } }
function allowedDomain(domain) {
  if (!domain || NON_VIDEO.test(domain) || [...BLOCKED].some(x => domain === x || domain.endsWith('.'+x))) return false;
  return domain.includes('.') && !/\.(pdf|png|jpg|jpeg|webp|zip)$/i.test(domain);
}
async function getSources(force=false) {
  if (!force && Date.now()-cachedSources.at < 6*60*60*1000 && cachedSources.items.length) return cachedSources.items;
  const r = await fetch(FMHY_URL, {headers:{'user-agent':'FrameFinder/1.0 (local personal tool)'}});
  if (!r.ok) throw new Error(`FMHY directory returned ${r.status}`);
  const html = await r.text();
  const streamingStart = html.indexOf('Streaming Sites');
  const streamingEnd = html.indexOf('Stream Lounges', streamingStart + 1);
  const section = html.slice(Math.max(0, streamingStart), streamingEnd > streamingStart ? streamingEnd : Math.min(html.length, streamingStart+150000));
  const found = new Map();
  const re = /<a\b[^>]*href="(https?:\/\/[^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(section))) {
    const url = m[1].replace(/&amp;/g,'&');
    const domain = domainOf(url);
    const label = m[2].replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&#39;/g,"'").trim();
    if (!allowedDomain(domain) || !label || label.length > 70) continue;
    if (!found.has(domain)) found.set(domain, {name:label, domain, url:`https://${domain}/`});
  }
  const items = [...found.values()];
  if (!items.length) throw new Error('Could not extract streaming sites from the FMHY page.');
  cachedSources = {at:Date.now(), items};
  return items;
}
function cleanText(s='') { return s.replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim(); }
async function searchDomain(domain, title, type) {
  const query = `site:${domain} ${JSON.stringify(title)} ${type === 'tv' ? 'tv series' : 'movie'}`;
  const url = 'https://html.duckduckgo.com/html/?q='+encodeURIComponent(query);
  const r = await fetch(url, {headers:{'user-agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36'}});
  if (!r.ok) return [];
  const html = await r.text();
  const results=[];
  const re=/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while((m=re.exec(html)) && results.length<2) {
    let href=m[1].replace(/&amp;/g,'&');
    try { const u=new URL(href); const actual=u.searchParams.get('uddg'); if(actual) href=decodeURIComponent(actual); } catch {}
    try { const u=new URL(href); if(u.protocol!=='https:' || (u.hostname!==domain && !u.hostname.endsWith('.'+domain))) continue; } catch { continue; }
    results.push({url:href,title:cleanText(m[2]),domain});
  }
  return results;
}
async function findCandidates(title, type, onProgress=()=>{}) {
  const sources = await getSources();
  const selected = sources.slice(0, 70);
  let finished=0; const all=[];
  const queue=[...selected];
  const workers=Array.from({length:8}, async()=>{
    while(queue.length){
      const source=queue.shift();
      try { const hits=await searchDomain(source.domain,title,type); all.push(...hits.map(h=>({...h,sourceName:source.name}))); }
      catch {}
      finished++; onProgress({finished,total:selected.length,domain:source.domain});
    }
  });
  await Promise.all(workers);
  const unique=new Map(); for(const hit of all) if(!unique.has(hit.url)) unique.set(hit.url,hit);
  return [...unique.values()].slice(0,25);
}
async function ensureBrowser() { if(!activeBrowser || !activeBrowser.isConnected()) activeBrowser=await chromium.launch({headless:true}); return activeBrowser; }
async function captureFromUrl(candidate, seconds) {
  const host=domainOf(candidate);
  const sources=await getSources();
  if(!sources.some(s=>host===s.domain || host.endsWith('.'+s.domain))) throw new Error('That result is not from the refreshed FMHY streaming directory.');
  const browser=await ensureBrowser();
  const context=await browser.newContext({viewport:{width:1365,height:900}, acceptDownloads:false});
  const page=await context.newPage();
  await page.route('**/*', route=>{
    const req=route.request();
    if(['websocket'].includes(req.resourceType())) return route.abort();
    return route.continue();
  });
  try {
    await page.goto(candidate,{waitUntil:'domcontentloaded',timeout:35000});
    await page.waitForTimeout(3500);
    const frames=page.frames();
    for (const frame of frames) {
      const videos=frame.locator('video');
      const count=await videos.count().catch(()=>0);
      for(let i=0;i<count;i++) {
        const v=videos.nth(i);
        const meta=await v.evaluate(el=>({duration:el.duration,ready:el.readyState,paused:el.paused,videoWidth:el.videoWidth,videoHeight:el.videoHeight})).catch(()=>null);
        if(!meta || !meta.videoWidth || !meta.videoHeight || (Number.isFinite(meta.duration) && seconds>meta.duration)) continue;
        const result=await v.evaluate(async(el,t)=>{
          el.muted=true;
          if(el.readyState<2) await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Video data did not load')),12000);el.addEventListener('loadeddata',()=>{clearTimeout(timer);resolve()},{once:true});});
          el.currentTime=t;
          await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Could not seek to timestamp')),12000);el.addEventListener('seeked',()=>{clearTimeout(timer);resolve()},{once:true});});
          return {width:el.videoWidth,height:el.videoHeight,time:el.currentTime,duration:el.duration};
        },seconds).catch(()=>null);
        if(!result) continue;
        await page.waitForTimeout(300);
        const buffer=await v.screenshot({type:'png',timeout:10000}).catch(()=>null);
        if(buffer && buffer.length>5000) return {image:buffer.toString('base64'),time:result.time,width:result.width,height:result.height,url:candidate};
      }
    }
    throw new Error('A playable, capturable video frame was not found. The site may use a protected player, an inaccessible embedded frame, or may not have loaded the title.');
  } finally { await context.close(); }
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.md':'text/markdown; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type'});return res.end();}
  try {
    if(u.pathname==='/api/sources') return send(res,200,{count:(await getSources()).length,updated:new Date(cachedSources.at).toISOString(),source:'FMHY Streaming Wiki'});
    if(u.pathname==='/api/refresh') {const items=await getSources(true);return send(res,200,{count:items.length,updated:new Date(cachedSources.at).toISOString()});}
    if(u.pathname==='/api/search' && req.method==='POST') {
      let body='';for await(const chunk of req)body+=chunk;const data=JSON.parse(body);
      const title=String(data.title||'').trim(), type=data.type==='tv'?'tv':'movie';
      if(!title || title.length>160) return send(res,400,{error:'Enter a movie or show title.'});
      const hits=await findCandidates(title,type);
      return send(res,200,{results:hits,checked:Math.min(70,(await getSources()).length),message:hits.length?'Candidate pages found. Trying to capture a frame…':'No indexed FMHY pages found for this title.'});
    }
    if(u.pathname==='/api/capture' && req.method==='POST') {
      let body='';for await(const chunk of req)body+=chunk;const data=JSON.parse(body);
      const url=String(data.url||'');const seconds=Number(data.seconds);
      if(!url || !Number.isFinite(seconds) || seconds<0 || seconds>24*3600) return send(res,400,{error:'Invalid result or timestamp.'});
      const shot=await captureFromUrl(url,seconds);
      return send(res,200,shot);
    }
    if(u.pathname==='/api/health') return send(res,200,{ok:true});
    const requested=decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname);
    const file=path.resolve(__dirname,'.'+requested);
    if(!file.startsWith(__dirname+path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res,404,'Not found','text/plain; charset=utf-8');
    send(res,200,fs.readFileSync(file),mime[path.extname(file)]||'application/octet-stream');
  } catch(e) { send(res,500,{error:e.message||'Unexpected error'}); }
});
server.listen(PORT,()=>console.log(`Frame Finder running at http://localhost:${PORT}`));
process.on('SIGINT',async()=>{if(activeBrowser)await activeBrowser.close();server.close(()=>process.exit(0));});

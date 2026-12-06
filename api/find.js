import { chromium } from 'playwright-core';

export const config = { maxDuration: 60 };
const FMHY_WIKI = 'https://github.com/fmhy/FMHY/wiki/Streaming';
const BLOCKED = ['netflix.com','primevideo.com','amazon.com','disneyplus.com','hulu.com','max.com','hbomax.com','paramountplus.com','peacocktv.com','tv.apple.com'];
const EXCLUDED = ['reddit.com','discord.com','discord.gg','telegram.me','t.me','github.com','youtube.com','x.com','twitter.com','facebook.com'];
let sourceCache = { at: 0, items: [] };
const decode = s => s.replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&#x2F;/g,'/');
const domainOf = value => { try { return new URL(value).hostname.toLowerCase().replace(/^www\./,''); } catch { return ''; } };
const isBlocked = d => [...BLOCKED,...EXCLUDED].some(x=>d===x||d.endsWith('.'+x));

async function getFmhySources(){
  if(sourceCache.items.length && Date.now()-sourceCache.at<6*60*60*1000)return sourceCache.items;
  const response=await fetch(FMHY_WIKI,{headers:{'user-agent':'FrameFinder/1.0'}});
  if(!response.ok)throw new Error('Could not refresh the FMHY streaming directory.');
  const html=await response.text();
  const startCandidates=[html.indexOf('Streaming Sites'),html.indexOf('► Streaming Sites')].filter(x=>x>=0);
  const start=startCandidates.length?Math.min(...startCandidates):-1;
  const endCandidates=[html.indexOf('Download Sites',start+1),html.indexOf('► Download Sites',start+1)].filter(x=>x>start);
  const end=endCandidates.length?Math.min(...endCandidates):Math.min(html.length,(start<0?0:start)+220000);
  const section=html.slice(Math.max(0,start),end);
  const found=new Map();
  const re=/<a\b[^>]*href=["'](https?:\/\/[^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while((m=re.exec(section))){const url=decode(m[1]);const domain=domainOf(url);const label=m[2].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();if(!domain||isBlocked(domain)||!domain.includes('.')||!label||label.length>80)continue;if(!found.has(domain))found.set(domain,{domain,name:label,url:`https://${domain}/`});}
  const items=[...found.values()];if(!items.length)throw new Error('FMHY returned no readable streaming sources. Try again later.');
  sourceCache={at:Date.now(),items};return items;
}
function cleanText(s=''){return decode(s.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim());}
async function searchDomain(domain,title){
  const q=`site:${domain} "${title}"`;
  const url='https://html.duckduckgo.com/html/?q='+encodeURIComponent(q);
  const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0 (compatible; FrameFinder/1.0)'}});
  if(!r.ok)return [];
  const html=await r.text(),out=[];
  const re=/<a[^>]+class=["'][^"']*result__a[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;while((m=re.exec(html))&&out.length<2){let href=decode(m[1]);try{const u=new URL(href);const real=u.searchParams.get('uddg');if(real)href=decodeURIComponent(real)}catch{}const d=domainOf(href);if(!d||(d!==domain&&!d.endsWith('.'+domain)))continue;out.push({url:href,title:cleanText(m[2]),domain});}return out;
}
async function searchCandidates(title,sources){
  const pool=sources.slice(0,42),queue=[...pool],hits=[];let workers=Array.from({length:7},async()=>{while(queue.length){const s=queue.shift();try{const found=await searchDomain(s.domain,title);hits.push(...found.map(x=>({...x,sourceName:s.name})));}catch{}}});await Promise.all(workers);
  const seen=new Set();return hits.filter(x=>!seen.has(x.url)&&seen.add(x.url)).slice(0,12);
}
async function connectBrowser(){
  const endpoint=process.env.BROWSERLESS_URL;
  if(!endpoint)throw new Error('Screenshot capture is not configured yet. Add a Browserless connection URL in Vercel project environment variables.');
  return chromium.connectOverCDP(endpoint,{timeout:15000});
}
async function capture(browser,candidate,seconds){
  const context=await browser.newContext({viewport:{width:1280,height:800},acceptDownloads:false});const page=await context.newPage();
  try{
    await page.goto(candidate.url,{waitUntil:'domcontentloaded',timeout:18000});await page.waitForTimeout(2200);
    for(const frame of page.frames()){
      const videos=frame.locator('video');const count=await videos.count().catch(()=>0);
      for(let i=0;i<Math.min(count,3);i++){
        const video=videos.nth(i);const meta=await video.evaluate(v=>({width:v.videoWidth,height:v.videoHeight,duration:v.duration,ready:v.readyState})).catch(()=>null);
        if(!meta||!meta.width||!meta.height||(Number.isFinite(meta.duration)&&seconds>meta.duration))continue;
        const sought=await video.evaluate(async(v,t)=>{v.muted=true;if(v.readyState<2)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Video data timeout')),8000);v.addEventListener('loadeddata',()=>{clearTimeout(timer);resolve()},{once:true})});v.currentTime=t;await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Seek timeout')),8000);v.addEventListener('seeked',()=>{clearTimeout(timer);resolve()},{once:true})});return {time:v.currentTime,width:v.videoWidth,height:v.videoHeight}},seconds).catch(()=>null);
        if(!sought)continue;await page.waitForTimeout(250);const buffer=await video.screenshot({type:'png',timeout:7000}).catch(()=>null);if(buffer&&buffer.length>3000)return {image:buffer.toString('base64'),source:candidate.sourceName,timeLabel:new Date(sought.time*1000).toISOString().slice(11,19)};
      }
    }
    return null;
  }finally{await context.close().catch(()=>{});}
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Method not allowed'});}
  try{
    const title=String(req.body?.title||'').trim(),seconds=Number(req.body?.seconds);
    if(!title||title.length>140||!Number.isFinite(seconds)||seconds<0||seconds>86400)return res.status(400).json({error:'Enter a title and a valid timestamp.'});
    const sources=await getFmhySources();const candidates=await searchCandidates(title,sources);
    if(!candidates.length)return res.status(200).json({message:`No indexed results found across ${Math.min(42,sources.length)} FMHY-listed websites.`});
    const browser=await connectBrowser();
    try{for(const candidate of candidates.slice(0,5)){try{const result=await capture(browser,candidate,seconds);if(result)return res.status(200).json(result)}catch{}}}finally{await browser.close().catch(()=>{});}
    return res.status(200).json({message:`Found ${candidates.length} possible pages, but none exposed a capturable video at that timestamp. The sites may use protected or custom players.`});
  }catch(error){return res.status(500).json({error:error?.message||'Unexpected server error.'});}
}

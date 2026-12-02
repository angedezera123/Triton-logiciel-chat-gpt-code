'use strict';
const crypto=require('node:crypto');
const ORIGIN=(process.env.PUBLIC_ORIGIN||'https://reunion-assassins-online.onrender.com').replace(/\/$/,'');
const BASE=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
const KEY=process.env.SUPABASE_PUBLISHABLE_KEY||process.env.SUPABASE_ANON_KEY||'';
const ready=Boolean(/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(BASE)&&KEY);
const emailEnabled=ready&&process.env.AUTH_EMAIL_ENABLED==='true';
const social={google:ready&&process.env.AUTH_GOOGLE_ENABLED==='true',facebook:false};
const callback=ORIGIN+'/auth/callback';
const secure=ORIGIN.startsWith('https:')?'; Secure':'';
const cookie=(name,value,age)=>`assassins_${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${age}`;
function cookies(req){const out={};for(const part of String(req.headers.cookie||'').split(';')){const i=part.indexOf('=');if(i>0){try{out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1))}catch{}}}return out}
function put(res,...values){res.setHeader('Set-Cookie',[...(res.getHeader('Set-Cookie')||[]),...values])}
function clear(res){put(res,cookie('access','',0),cookie('refresh','',0),cookie('pkce','',0))}
function save(res,data){if(!data.access_token||!data.refresh_token)throw new Error('Session non reçue.');put(res,cookie('access',data.access_token,Math.max(1,Math.min(86400,Number(data.expires_in)||3600)-15)),cookie('refresh',data.refresh_token,60*60*24*30))}
function reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))}
function redirect(res,url){res.writeHead(303,{'Location':url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end()}
function err(msg,status=400){throw Object.assign(new Error(msg),{status})}
const publicProfile=u=>({id:u.id,email:u.email||'',name:String(u.user_metadata?.game_name||'').slice(0,20),avatar:Number.isInteger(u.user_metadata?.game_avatar)?Math.min(8,Math.max(0,u.user_metadata.game_avatar)):0,provider:u.app_metadata?.provider||'email'});
const validName=x=>{const s=String(x||'').trim();if(s.length<2||s.length>20||/[\u0000-\u001f\u007f]/.test(s))err('Choisis un pseudo de 2 à 20 caractères.');return s};
const validAvatar=x=>Number.isInteger(x)&&x>=0&&x<=8?x:0;
const pkce=()=>{const v=crypto.randomBytes(48).toString('base64url');return {v,c:crypto.createHash('sha256').update(v).digest('base64url')}};
async function call(path,{method='GET',body,token}={}){let response;try{response=await fetch(BASE+'/auth/v1'+path,{method,headers:{apikey:KEY,...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)})}catch{err('Le service de connexion est momentanément indisponible.',503)}
 let d={};try{d=await response.json()}catch{}if(!response.ok){const code=d.error_code||d.code;if(code==='email_not_confirmed')err('Confirme ton adresse e-mail avant de te connecter.',401);if(code==='weak_password')err('Choisis un mot de passe plus fort.');if(response.status===429)err('Trop de tentatives. Réessaie plus tard.',429);if(code==='email_address_not_authorized')err('Envoi de confirmation non configuré pour cette adresse.',503);if(response.status>=500)err('Le service de connexion est indisponible.',503);err('Connexion ou demande refusée. Vérifie tes informations.',response.status===401?401:400)}return d}
async function current(req,res){if(!ready)return null;const c=cookies(req);if(c.assassins_access){try{return {user:await call('/user',{token:c.assassins_access}),access:c.assassins_access}}catch(e){if(e.status===503)throw e}}
 if(!c.assassins_refresh)return null;try{const d=await call('/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:c.assassins_refresh}});save(res,d);return {user:d.user||await call('/user',{token:d.access_token}),access:d.access_token}}catch(e){if(e.status===503||e.status===429)throw e;clear(res);return null}}
async function profileRows(a, method='GET', data){
 if(!a.user.email_confirmed_at)err('Confirme ton adresse e-mail.',403);
 const endpoint=BASE+'/rest/v1/player_profiles'+(method==='GET'?'?user_id=eq.'+encodeURIComponent(a.user.id)+'&select=name,avatar':'?on_conflict=user_id');
 let r;try{r=await fetch(endpoint,{method,headers:{apikey:KEY,Authorization:'Bearer '+a.access,'Content-Type':'application/json',...(method==='POST'?{Prefer:'resolution=merge-duplicates,return=representation'}:{})},...(data?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(10000)})}catch{err('Profils momentanément indisponibles.',503)}
 if(!r.ok)err('Impossible d’accéder au profil.',r.status>=500?503:403);
 return r.json();
}
async function loadProfile(a){const p=publicProfile(a.user),rows=await profileRows(a);return rows[0]?{...p,name:rows[0].name,avatar:rows[0].avatar}:p}
const rates=new Map();
function throttle(req){const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'').split(',').at(-1).trim();const now=Date.now();if(rates.size>5000){for(const [k,v] of rates)if(v.until<now)rates.delete(k);if(rates.size>5000)err('Trop de demandes.',429)}let entry=rates.get(ip);if(!entry||entry.until<now){entry={count:0,until:now+60000};rates.set(ip,entry)}if(++entry.count>15)err('Trop de tentatives. Réessaie dans une minute.',429)}
async function handle(req,res,u,readBody){const path=u.pathname;if(!path.startsWith('/api/auth/')&&path!=='/auth/callback')return false;
 try{
 if(path==='/api/auth/config'&&req.method==='GET'){reply(res,200,{enabled:ready,email:emailEnabled,google:social.google,facebook:false});return true}
 if(!ready)err('La connexion aux profils n’est pas encore activée.',503);
 if(req.method==='POST'&&(req.headers.origin!==ORIGIN||!String(req.headers['content-type']||'').startsWith('application/json')))err('Requête non autorisée.',403);
 if(path==='/api/auth/me'&&req.method==='GET'){const a=await current(req,res);reply(res,200,{profile:a?await loadProfile(a):null});return true}
 if(path==='/auth/callback'&&req.method==='GET'){const code=u.searchParams.get('code'),v=cookies(req).assassins_pkce;if(!code||!v||u.searchParams.get('error')){redirect(res,'/?auth=error');return true}try{const d=await call('/token?grant_type=pkce',{method:'POST',body:{auth_code:code,code_verifier:v}});if(!d.user?.email_confirmed_at)err('Adresse non confirmée.',403);save(res,d);put(res,cookie('pkce','',0));redirect(res,'/?auth=success')}catch{put(res,cookie('pkce','',0));redirect(res,'/?auth=error')}return true}
 if(req.method!=='POST')err('Page introuvable.',404);throttle(req);const b=await readBody(req);
 if(path==='/api/auth/oauth'){const provider=b.provider;if(!Object.hasOwn(social,provider)||!social[provider])err('Cette connexion n’est pas encore configurée.',503);const {v,c}=pkce();put(res,cookie('pkce',v,900));const target=new URL(BASE+'/auth/v1/authorize');target.searchParams.set('provider',provider);target.searchParams.set('redirect_to',callback);target.searchParams.set('code_challenge',c);target.searchParams.set('code_challenge_method','s256');reply(res,200,{url:target.href});return true}
 if(path==='/api/auth/signup'||path==='/api/auth/login'){if(!emailEnabled)err('La connexion par e-mail attend la configuration du service de confirmation.',503);const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length>128||!password)err('Adresse e-mail ou mot de passe invalide.');if(path.endsWith('/signup')){if(password.length<10)err('Utilise au moins 10 caractères pour ton mot de passe.');const name=validName(b.name),{v,c}=pkce();const d=await call('/signup?redirect_to='+encodeURIComponent(callback),{method:'POST',body:{email,password,data:{game_name:name,game_avatar:validAvatar(b.avatar)},code_challenge:c,code_challenge_method:'s256'}});if(d.access_token){if(!d.user?.email_confirmed_at)err('Confirme ton adresse e-mail.',403);save(res,d);reply(res,200,{profile:publicProfile(d.user)})}else{put(res,cookie('pkce',v,86400));reply(res,200,{confirmation:true})}return true}const d=await call('/token?grant_type=password',{method:'POST',body:{email,password}});if(!d.user?.email_confirmed_at)err('Confirme ton adresse e-mail.',403);save(res,d);reply(res,200,{profile:await loadProfile({user:d.user,access:d.access_token})});return true}
 if(path==='/api/auth/profile'){const a=await current(req,res);if(!a)err('Connecte-toi pour enregistrer ton profil.',401);const name=validName(b.name),avatar=validAvatar(b.avatar);await profileRows(a,'POST',{user_id:a.user.id,name,avatar});reply(res,200,{profile:{...publicProfile(a.user),name,avatar}});return true}
 if(path==='/api/auth/logout'){const a=await current(req,res).catch(()=>null);if(a)await call('/logout?scope=local',{method:'POST',token:a.access}).catch(()=>{});clear(res);reply(res,200,{ok:true});return true}
 err('Page introuvable.',404);
 }catch(e){if(!res.headersSent)reply(res,e.status||500,{error:e.status?e.message:'Erreur de connexion.'})}return true}
module.exports={handle,current,ready,publicProfile};

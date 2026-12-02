'use strict';
const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
// French role names documented by the community wiki (Rôles, Assassin); source: https://wolvesville.fandom.com/fr/wiki/R%C3%B4les
// The exact private word pool of the official minigame is not published.
const account=require('./account');
const WORDS=[
  "Villageois",
  "Docteur",
  "Gardien de nuit",
  "Boucher",
  "Garde du corps",
  "Bodybuilder",
  "Apprentie voyante",
  "Sentinelle",
  "Tireur",
  "Garnement",
  "Geôlier",
  "Chevalier noir",
  "Courtisane",
  "Dame blanche",
  "Prêtre",
  "Arbalétrier",
  "Juge",
  "Voyante",
  "Analyste",
  "Voyante d'aura",
  "Voyante d'esprit",
  "Parieur",
  "Détective",
  "Médecin légiste",
  "Shérif",
  "Violoniste",
  "Médium",
  "Ritualiste",
  "Prestidigitateur",
  "Maire",
  "Boulanger",
  "Grand-mère grincheuse",
  "Pasteur",
  "Sorcière",
  "Forgeron",
  "Astronome",
  "Commère",
  "Vengeur",
  "Liseur de bonne aventure",
  "Carillonneur",
  "Chasseur de bêtes",
  "Trappeur",
  "Réfractaire",
  "Enfant fleur",
  "Pacifiste",
  "Cupidon",
  "Président",
  "Villageois maudit",
  "Pilleur de tombe",
  "Rôdeur",
  "Père Noël",
  "Lapin de Pâques",
  "Potiroi de l'épouvante",
  "Loup-Garou",
  "Jeune loup",
  "Loup-Parasite",
  "Loup-Chaton",
  "Loup-Influenceur",
  "Loup-Cauchemar",
  "Loup-Vaudou",
  "Loup-Ragan",
  "Loup des marais",
  "Loup-Chaman",
  "Fi-Loup",
  "Loup confus",
  "Loup-Nécrologue",
  "Loup-Gardien",
  "Loup-Pacifiste",
  "Loup-Gélatineux",
  "Loup de l'ombre",
  "Loup-Toxique",
  "Loup-Berserker",
  "Loup-Alpha",
  "Loup-Invocateur",
  "Loup-Têtu",
  "Loup-Voyant",
  "Sorcier",
  "Loup-Devin",
  "Fan des loups",
  "Fou",
  "Chasseur de têtes",
  "Anarchiste",
  "Tueur en série",
  "Cannibale",
  "Détective malfaisant",
  "Pyromane",
  "Bombardier",
  "Alchimiste",
  "Sirène",
  "Corrupteur",
  "Illusionniste",
  "Bandit",
  "Complice",
  "Gourou",
  "Zombie",
  "Instigateur",
  "Assassin"
];
const ALIASES={'ARBALÉTRIER':["TIREUR D’ÉLITE"], 'BOMBARDIER':['BOMBARDEUR']};
const normalize=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z]+/g,' ').trim();
const compact=s=>normalize(s).replace(/ /g,'');
function acceptGuess(guess,word){const g=compact(guess);if(!g)return false;if(g===compact(word))return true;const entry=Object.entries(ALIASES).find(([name])=>compact(name)===compact(word));return !!entry&&entry[1].some(a=>compact(a)===g)}
const token=()=>crypto.randomBytes(24).toString('hex');
const random=a=>a[crypto.randomInt(a.length)];
const fail=(msg,status=400)=>{throw Object.assign(new Error(msg),{status})};
function createServer(options={}){
 const rooms=new Map(), sessions=new Map(), durations={night:35000,day:60000,vote:25000,tie:20000,result:4000,jury:45000,...options.durations};
 const size=9, now=()=>Date.now(), onlineMs=9000, lobbyGraceMs=options.lobbyGraceMs??30000; let msgid=0;
 function touch(r){r.updated=now();r.rev++}
 function log(r,text,kind='system',from=null,to=null){r.messages.push({id:++msgid,text,kind,from,to,time:now()});if(r.messages.length>300)r.messages.shift();touch(r)}
 function phase(r,p){r.phase=p;r.deadline=durations[p]?now()+durations[p]:null;touch(r)}
 function alive(r){return r.players.filter(p=>p.alive)}
 function lookup(r,id){return r.players.find(p=>p.id===id)}
 function night(r){r.day++;r.players.forEach(p=>{p.protected=false;p.attempts=0;p.letters=[];p.solved=false});r.votes={};r.tied=[];r.round=1;r.crownWinner=null;r.lastResult=null;const choices=(options.words||WORDS).map(normalize).filter(w=>!r.used.includes(w));r.word=random(choices.length?choices:(options.words||WORDS).map(normalize));r.used.push(r.word);phase(r,'night');log(r,`Nuit ${r.day} : trouve le rôle en premier !`)}
 function day(r){phase(r,'day');log(r,`Le rôle était ${r.word}. ${r.crownWinner?lookup(r,r.crownWinner).name+' a gagné la couronne du Geek.':'Personne n’a trouvé le rôle.'}`);log(r,`Jour ${r.day} : formez vos alliances.`)}
 function voting(r){r.votes={};phase(r,'vote');log(r,'Le vote commence. Choisissez un assassin à éliminer.')}
 function tally(votes){const c={};Object.values(votes).forEach(id=>{if(id)c[id]=(c[id]||0)+1});return c}
 function top(c){const m=Math.max(0,...Object.values(c));return Object.keys(c).filter(k=>c[k]===m)}
 function resolve(r){const c=tally(r.votes),t=top(c);if(t.length!==1&&r.phase==='vote'){r.tied=t.length?t:alive(r).filter(p=>!p.protected).map(p=>p.id);r.votes={};phase(r,'tie');log(r,'Égalité ou absence de majorité : second vote.');return}const id=t.length===1?t[0]:random(alive(r)).id;lookup(r,id).alive=false;r.lastResult={id,counts:c,random:t.length!==1};phase(r,'result');log(r,`${lookup(r,id).name} est éliminé${t.length!==1?' par tirage au sort':''}.`)}
 function jury(r){r.votes={};phase(r,'jury');log(r,'Finale ! Les six éliminés choisissent le gagnant.')}
 function finish(r){const c=tally(r.votes),t=top(c);r.winners=t;r.finalCounts=c;phase(r,'end');log(r,t.length?`${t.map(id=>lookup(r,id).name).join(' et ')} : victoire !`:'Aucun vote : aucun gagnant.')}
 function advance(r){let n=now();if(r.phase==='lobby'){if(r.players.length===size&&r.players.every(p=>n-p.seen<onlineMs)){log(r,'9 joueurs connectés. La partie démarre automatiquement !');night(r)}return}if(!r.deadline||n<r.deadline)return;switch(r.phase){case 'night':day(r);break;case 'day':voting(r);break;case 'vote':case 'tie':resolve(r);break;case 'result':alive(r).length===3?jury(r):night(r);break;case 'jury':finish(r);break}}
 function view(r,p){advance(r);const publicPlayers=r.players.map(q=>({id:q.id,seat:q.seat,name:q.name,avatar:q.avatar,alive:q.alive,protected:q.protected,online:now()-q.seen<9000}));const allowed=r.phase==='night'&&p.alive&&!p.solved&&!r.crownWinner&&p.attempts<5;return {code:r.code,rev:r.rev,phase:r.phase,day:r.day,deadline:r.deadline,serverTime:now(),me:{id:p.id,crowns:p.crowns,attempts:p.attempts,letters:p.letters,solved:p.solved},players:publicPlayers,puzzle:r.phase==='night'&&p.alive?{mask:r.word.split('').map(c=>c===' '?' ':p.letters.includes(c)||p.solved?c:'_').join(''),allowed,winner:r.crownWinner}:null,vote:r.votes[p.id]||null,counts:['vote','tie','jury'].includes(r.phase)?tally(r.votes):{},tied:r.tied,lastResult:r.lastResult,winners:r.winners,finalCounts:r.finalCounts,messages:r.messages.filter(m=>m.kind==='private'?m.from===p.id||m.to===p.id:m.kind==='dead'?!p.alive:m.kind==='living'?p.alive:true)} }
 function getSession(req){const key=req.headers.authorization?.replace(/^Bearer /,'');const s=sessions.get(key);if(!s)fail('Session expirée. Retourne à l’accueil.',401);const r=rooms.get(s.code),p=r&&lookup(r,s.id);if(!p)fail('Salon introuvable.',404);p.seen=now();advance(r);return {r,p,key}}
 function add(r,b){if(r.phase!=='lobby'||r.players.length>=size)fail('Salon complet ou partie déjà commencée.',409);const name=String(b.name||'').trim().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,20);if(name.length<2)fail('Choisis un pseudo de 2 à 20 caractères.');if(r.players.some(p=>p.name.toLowerCase()===name.toLowerCase()))fail('Ce pseudo est déjà utilisé dans ce salon. Choisis-en un autre.');const id=crypto.randomBytes(8).toString('hex'), key=token(), seat=Array.from({length:9},(_,i)=>i+1).find(i=>!r.players.some(p=>p.seat===i));const p={id,name,seat,avatar:Number.isInteger(b.avatar)?Math.max(0,Math.min(8,b.avatar)):seat-1,alive:true,crowns:0,protected:false,attempts:0,letters:[],solved:false,seen:now(),lastChat:0};r.players.push(p);r.players.sort((a,b)=>a.seat-b.seat);sessions.set(key,{code:r.code,id});log(r,`${name} rejoint le salon.`);return {token:key,state:view(r,p)}}
 function newRoom(){let code;do{code=crypto.randomBytes(4).toString('hex').slice(0,6).toUpperCase()}while(rooms.has(code));const r={code,players:[],phase:'lobby',deadline:null,day:0,rev:0,updated:now(),messages:[],used:[],votes:{},tied:[],winners:[],finalCounts:{}};rooms.set(code,r);return r}
 function remove(r,p){r.players=r.players.filter(q=>q.id!==p.id);for(const [k,s] of sessions)if(s.code===r.code&&s.id===p.id)sessions.delete(k);if(!r.players.length)rooms.delete(r.code);else log(r,`${p.name} quitte le salon.`)}
 function prune(r){if(r.phase!=='lobby')return;for(const p of [...r.players])if(now()-p.seen>=lobbyGraceMs)remove(r,p)}
 function match(b){for(const r of rooms.values())prune(r);const name=String(b.name||'').trim().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,20);if(name.length<2)fail('Choisis un pseudo de 2 à 20 caractères.');const waiting=[...rooms.values()].filter(r=>r.phase==='lobby'&&r.players.length<size).sort((a,b)=>b.players.length-a.players.length);const r=waiting[0]||newRoom();let unique=name;for(let i=2;r.players.some(p=>p.name.toLowerCase()===unique.toLowerCase());i++){const suffix=' '+i;unique=name.slice(0,20-suffix.length)+suffix}return add(r,{...b,name:unique})}
 function action(r,p,b,key){const a=b.action,target=lookup(r,b.target);if(a==='leave'){if(r.phase!=='lobby'&&r.phase!=='end')fail('Tu peux fermer la page et revenir dans la partie.');remove(r,p);return {left:true}}
 if(a==='start')fail('La partie est lancée automatiquement par le serveur.',403);
 else if(a==='chat'){const text=String(b.text||'').trim().slice(0,300);if(!text)fail('Message vide.');if(now()-p.lastChat<600)fail('Attends un instant avant de renvoyer un message.',429);if(r.phase==='end')fail('La partie est terminée.');if(b.target){if(!target||target.id===p.id||target.alive!==p.alive)fail('Destinataire indisponible.');p.lastChat=now();log(r,text,'private',p.id,target.id)}else{p.lastChat=now();log(r,text,r.phase==='lobby'?'public':r.phase==='jury'?'public':p.alive?'living':'dead',p.id)}}
 else if(a==='letter'||a==='guess'){if(r.phase!=='night'||!p.alive||p.solved||r.crownWinner||p.attempts>=5)fail('Le défi est terminé pour toi.');if(a==='letter'){const l=normalize(b.value);if(!/^[A-Z]$/.test(l)||p.letters.includes(l))fail('Lettre invalide ou déjà utilisée.');p.letters.push(l);if(!r.word.includes(l))p.attempts++;p.solved=r.word.split('').every(c=>c===' '||p.letters.includes(c))}else{const g=normalize(b.value);if(!g)fail('Écris un rôle.');p.solved=acceptGuess(g,r.word);if(!p.solved)p.attempts++}if(p.solved){r.crownWinner=p.id;p.crowns++;log(r,`${p.name} a remporté la couronne du Geek !`);day(r)}else touch(r)}
 else if(a==='protect'){if(r.phase!=='day'||!p.alive||p.crowns<1||!target?.alive||target.protected)fail('Couronne ou cible indisponible.');p.crowns--;target.protected=true;log(r,`${p.name} protège ${target.name} avec une couronne.`)}
 else if(a==='vote'){const juryVote=r.phase==='jury';if(!['vote','tie','jury'].includes(r.phase)||(juryVote?p.alive:!p.alive))fail('Tu ne peux pas voter maintenant.');if(b.target!==null&&(!target?.alive||target.id===p.id||(!juryVote&&target.protected)||(r.phase==='tie'&&!r.tied.includes(target.id))))fail('Cible non autorisée.');r.votes[p.id]=b.target;touch(r)}
 else fail('Action inconnue.');return {state:view(r,p)}}
 function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))}
 async function body(req){let s='';for await(const chunk of req){s+=chunk;if(s.length>8192)fail('Requête trop grande.',413)}try{const b=JSON.parse(s||'{}');if(!b||typeof b!=='object'||Array.isArray(b))fail('Requête invalide.');return b}catch{fail('JSON invalide.')}}
 const files={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/app.js':'app.js','/menu.js':'menu.js','/account-ui.js':'account-ui.js','/manifest.webmanifest':'manifest.webmanifest','/icon.svg':'icon.svg'};
 const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'};
 const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,'http://localhost'),route=u.pathname;if(await account.handle(req,res,u,body))return;if(req.method==='GET'&&files[route]){const file=path.join(__dirname,'public',files[route]);res.writeHead(200,{'Content-Type':types[path.extname(file)],'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self' https://www.gstatic.com https://apis.google.com; style-src 'self'; img-src 'self' data: https://*.googleusercontent.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://www.gstatic.com https://*.firebaseapp.com https://apis.google.com; frame-src https://*.firebaseapp.com https://accounts.google.com; base-uri 'none'; frame-ancestors 'none'",'Cache-Control':'no-cache'});return res.end(fs.readFileSync(file))}if(route==='/api/health')return json(res,200,{ok:true});if(req.method==='GET'&&route==='/api/rooms'){for(const r of rooms.values())prune(r);const all=[...rooms.values()];return json(res,200,{waiting:all.filter(r=>r.phase==='lobby').reduce((n,r)=>n+r.players.length,0),active:all.filter(r=>r.phase!=='lobby'&&r.phase!=='end').length})}if(req.method==='POST'&&route==='/api/match'){const b=await body(req);const key=req.headers.authorization?.replace(/^Bearer /,'');const old=sessions.get(key);if(old&&rooms.has(old.code)){const {r,p}=getSession(req);return json(res,200,{token:key,state:view(r,p)})}return json(res,200,match(b))}if(req.method==='GET'&&route==='/api/state'){const {r,p}=getSession(req);return json(res,200,{state:view(r,p)})}if(req.method==='POST'&&route==='/api/action'){const b=await body(req),{r,p,key}=getSession(req);return json(res,200,action(r,p,b,key))}json(res,404,{error:'Page introuvable.'})}catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Erreur du serveur.'});if(!e.status)console.error(e)}});
 const loop=setInterval(()=>{for(const r of rooms.values()){prune(r);if(!rooms.has(r.code))continue;advance(r);if(now()-r.updated>4*3600000&&r.players.every(p=>now()-p.seen>4*3600000)){rooms.delete(r.code);for(const [k,s] of sessions)if(s.code===r.code)sessions.delete(k)}}},200);loop.unref();server.on('close',()=>clearInterval(loop));return server;
}
if(require.main===module){const port=Number(process.env.PORT)||3000;createServer().listen(port,'0.0.0.0',()=>console.log(`Réunion des assassins : http://localhost:${port}`))}
module.exports={createServer,WORDS,normalize,acceptGuess};

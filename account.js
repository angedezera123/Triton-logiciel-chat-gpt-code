'use strict';
// Firebase Web configuration is public by design. Never put service-account
// credentials or private keys in this configuration.
function firebaseConfig(){
 let raw={};
 try{if(process.env.FIREBASE_WEB_CONFIG)raw=JSON.parse(process.env.FIREBASE_WEB_CONFIG)}catch{return null}
 if(!raw||typeof raw!=='object')return null;
 const config={apiKey:raw.apiKey||process.env.FIREBASE_API_KEY,authDomain:raw.authDomain||process.env.FIREBASE_AUTH_DOMAIN,projectId:raw.projectId||process.env.FIREBASE_PROJECT_ID,appId:raw.appId||process.env.FIREBASE_APP_ID};
 if(typeof config.projectId!=='string'||!/^[a-z0-9][a-z0-9-]{3,62}$/.test(config.projectId)||config.authDomain!==config.projectId+'.firebaseapp.com'||typeof config.apiKey!=='string'||!/^AIza[A-Za-z0-9_-]{20,}$/.test(config.apiKey)||typeof config.appId!=='string'||!/^1:[0-9]+:web:[a-f0-9]+$/i.test(config.appId))return null;
 return config;
}
const firebase=firebaseConfig();
async function handle(req,res,u){
 if(!u.pathname.startsWith('/api/auth/')&&u.pathname!=='/auth/callback')return false;
 const config=u.pathname==='/api/auth/config'&&req.method==='GET';
 res.writeHead(config?200:404,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 res.end(JSON.stringify(config?{enabled:!!firebase,google:!!firebase,facebook:false,firebase}:{error:'Cette route de connexion n’est plus utilisée.'}));
 return true;
}
module.exports={handle,ready:!!firebase};

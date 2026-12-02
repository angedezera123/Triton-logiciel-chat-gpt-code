'use strict';
(()=>{
const el=id=>document.getElementById(id);
let config={enabled:false},profile=null,signup=false,pending=false,sdk=null,auth=null,initializing=true;
const dialog=el('account-dialog'),status=el('account-status');
function inform(t){status.textContent=t||''}
function selectedAvatar(){const item=document.querySelector('#avatars button.active');return item?Number(item.dataset.avatar):0}
const marker=()=>location.origin+'/icon.svg?avatar=';
function fromUser(u){if(!u||!u.emailVerified)return null;const p=String(u.photoURL||'');const avatar=p.startsWith(marker())&&/^[0-8]$/.test(p.slice(marker().length))?+p.slice(marker().length):0;return {id:u.uid,email:u.email||'',name:p.startsWith(marker())?String(u.displayName||'').slice(0,20):'',avatar}}
function setProfile(p,apply=true){profile=p;if(p){el('account-title').textContent=p.name||'Mon profil';el('account-description').textContent=p.email||'Compte connecté';el('account-open').hidden=true;el('account-tools').hidden=false;if(apply){if(p.name)el('name').value=p.name;document.querySelector(`#avatars [data-avatar="${p.avatar}"]`)?.click()}}else{el('account-title').textContent='Mon profil';el('account-description').textContent=config.enabled?'Connecte-toi pour retrouver ton profil.':'Connexion aux comptes bientôt disponible.';el('account-open').hidden=false;el('account-tools').hidden=true}}
function render(){const ready=!!auth&&!initializing;el('account-heading').textContent=signup?'Créer mon profil':'Connexion';el('account-name-row').hidden=!signup;el('account-name').required=signup;el('account-name').minLength=signup?2:0;el('account-password').minLength=signup?10:1;el('account-password').autocomplete=signup?'new-password':'current-password';el('account-submit').textContent=signup?'Créer mon compte':'Se connecter';el('account-switch').textContent=signup?'Déjà un compte ? Se connecter':'Pas de compte ? Créer un profil';el('account-submit').disabled=!ready||pending;el('account-google').disabled=!ready||pending;el('account-facebook').hidden=true;el('account-social-status').textContent=initializing?'Chargement de Firebase…':!ready?'Le projet Firebase doit encore être configuré.':'';el('account-email').disabled=!ready||pending;el('account-password').disabled=!ready||pending;el('account-name').disabled=!ready||pending;el('account-reset').hidden=signup;el('account-reset').disabled=!ready||pending;el('account-resend').hidden=!auth?.currentUser||auth.currentUser.emailVerified;el('account-resend').disabled=pending}
function error(e){return ({
'auth/invalid-email':'Adresse e-mail invalide.',
'auth/invalid-credential':'Adresse e-mail ou mot de passe incorrect.',
'auth/wrong-password':'Adresse e-mail ou mot de passe incorrect.',
'auth/user-not-found':'Adresse e-mail ou mot de passe incorrect.',
'auth/email-already-in-use':'Cette adresse e-mail est déjà utilisée.',
'auth/weak-password':'Choisis un mot de passe plus fort.',
'auth/too-many-requests':'Trop de tentatives. Réessaie plus tard.',
'auth/popup-closed-by-user':'La fenêtre Google a été fermée.',
'auth/popup-blocked':'Autorise les fenêtres de connexion Google dans ton navigateur.',
'auth/unauthorized-domain':'Le domaine du jeu doit être autorisé dans Firebase.',
'auth/operation-not-allowed':'Cette méthode de connexion doit être activée dans Firebase.',
'auth/network-request-failed':'Connexion réseau indisponible.',
'auth/account-exists-with-different-credential':'Connecte-toi avec la méthode déjà utilisée pour cette adresse.'
})[e?.code]||'La demande a échoué. Réessaie plus tard.'}
function validName(value){const n=String(value||'').trim();if(n.length<2||n.length>20||/[\u0000-\u001f\u007f]/.test(n))throw new Error('Choisis un pseudo de 2 à 20 caractères.');return n}
function notifyProfile(){setProfile(fromUser(auth.currentUser));dialog.close();window.dispatchEvent(new CustomEvent('game-profile-ready'))}
el('account-open').onclick=()=>{signup=false;el('account-name').value=el('name').value;inform(!auth?'Le service Firebase n’est pas encore activé.':auth.currentUser&&!auth.currentUser.emailVerified?'Confirme ton adresse e-mail, puis reconnecte-toi.':'');render();dialog.showModal()};
el('account-close').onclick=()=>{el('account-password').value='';dialog.close()};
el('account-switch').onclick=()=>{signup=!signup;inform('');el('account-password').value='';render()};
el('account-form').onsubmit=async e=>{e.preventDefault();if(!auth||pending)return;pending=true;render();inform('Connexion…');try{
 const email=el('account-email').value.trim(),password=el('account-password').value;
 if(signup){let name;try{name=validName(el('account-name').value)}catch(e){inform(e.message);return}const result=await sdk.createUserWithEmailAndPassword(auth,email,password);await sdk.updateProfile(result.user,{displayName:name,photoURL:marker()+selectedAvatar()});el('account-password').value='';signup=false;await sdk.sendEmailVerification(result.user);inform('Compte créé ! Confirme ton adresse dans ta boîte mail, puis reconnecte-toi.');return}
 const result=await sdk.signInWithEmailAndPassword(auth,email,password);await sdk.reload(result.user);el('account-password').value='';if(!result.user.emailVerified){setProfile(null);inform('Confirme ton adresse e-mail avant de te connecter.');return}notifyProfile();
 }catch(e){inform(error(e))}finally{pending=false;render()}};
el('account-google').onclick=async()=>{if(!auth||pending)return;pending=true;render();inform('Connexion Google…');try{const provider=new sdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});const d=await sdk.signInWithPopup(auth,provider);if(!d.user.emailVerified){inform('Cette adresse Google doit être vérifiée.');return}notifyProfile()}catch(e){inform(error(e))}finally{pending=false;render()}};
el('account-reset').onclick=async()=>{if(!auth||pending)return;const email=el('account-email').value.trim();if(!email||!el('account-email').checkValidity()){inform('Indique ton adresse e-mail.');return}pending=true;render();try{await sdk.sendPasswordResetEmail(auth,email);inform('Si un compte existe, un lien de réinitialisation t’a été envoyé.')}catch(e){inform(e.code==='auth/user-not-found'?'Si un compte existe, un lien de réinitialisation t’a été envoyé.':error(e))}finally{pending=false;render()}};
el('account-resend').onclick=async()=>{if(!auth?.currentUser||pending)return;pending=true;render();try{await sdk.reload(auth.currentUser);if(auth.currentUser.emailVerified){notifyProfile();return}await sdk.sendEmailVerification(auth.currentUser);inform('Un nouveau lien de confirmation a été envoyé.')}catch(e){inform(error(e))}finally{pending=false;render()}};
el('account-save').onclick=async()=>{if(!profile||!auth?.currentUser||pending)return;let name;try{name=validName(el('name').value)}catch(e){el('account-description').textContent=e.message;return}pending=true;const b=el('account-save');b.disabled=true;try{await sdk.updateProfile(auth.currentUser,{displayName:name,photoURL:marker()+selectedAvatar()});setProfile(fromUser(auth.currentUser),false);b.textContent='Profil enregistré !'}catch(e){b.textContent=error(e)}finally{pending=false;b.disabled=false;setTimeout(()=>{b.textContent='Enregistrer mon profil'},3000)}};
el('account-logout').onclick=async()=>{if(pending||!auth)return;pending=true;try{await sdk.signOut(auth);setProfile(null)}catch(e){el('account-description').textContent=error(e)}finally{pending=false;render()}};
async function init(){try{const response=await fetch('/api/auth/config',{cache:'no-store'});if(!response.ok)throw Error('config');config=await response.json();if(!config.enabled||!config.firebase){setProfile(null);return}const [app,authentication]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js')]);sdk=authentication;auth=sdk.getAuth(app.initializeApp(config.firebase));auth.languageCode='fr';await auth.authStateReady();sdk.onAuthStateChanged(auth,u=>{if(!pending)setProfile(fromUser(u));render()});setProfile(fromUser(auth.currentUser));}catch(e){auth=null;setProfile(null);inform('Firebase est momentanément indisponible.')}finally{initializing=false;render()}}
render();init();
})();

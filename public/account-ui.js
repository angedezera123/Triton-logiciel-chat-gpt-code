'use strict';

(async () => {
  const el = (id) => document.getElementById(id);
  const dialog = el('account-dialog');
  const status = el('account-status');
  const emailInput = el('account-email');
  const passwordInput = el('account-password');
  const nameInput = el('account-name');
  const saveButton = el('account-save');
  const logoutButton = el('account-logout');
  const inform = (message) => { status.textContent = message; };

  let config;
  try {
    const response = await fetch('/api/auth/config', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    config = await response.json();
    if (config.provider !== 'firebase') {
      await import('/account-supabase.js');
      return;
    }
  } catch {
    el('account-description').textContent = 'Le service de connexion est momentanément indisponible.';
    return;
  }

  let auth;
  let sdk;
  let profile = null;
  let signup = false;
  let pending = false;
  let initializing = true;
  let stateVersion = 0;
  let saveStatusTimer;

  const messages = {
    'auth/invalid-email': 'Adresse e-mail invalide.',
    'auth/invalid-credential': 'Adresse e-mail ou mot de passe incorrect.',
    'auth/invalid-login-credentials': 'Adresse e-mail ou mot de passe incorrect.',
    'auth/wrong-password': 'Adresse e-mail ou mot de passe incorrect.',
    'auth/user-not-found': 'Adresse e-mail ou mot de passe incorrect.',
    'auth/email-already-in-use': 'Cette adresse est déjà utilisée. Connecte-toi ou réinitialise ton mot de passe.',
    'auth/weak-password': 'Choisis un mot de passe plus fort.',
    'auth/password-does-not-meet-requirements': 'Utilise au moins 10 caractères pour ton mot de passe.',
    'auth/too-many-requests': 'Trop de tentatives. Réessaie plus tard.',
    'auth/popup-closed-by-user': 'La fenêtre Google a été fermée.',
    'auth/popup-blocked': 'Autorise les fenêtres de connexion Google dans ton navigateur, puis réessaie.',
    'auth/unauthorized-domain': 'La connexion Google est temporairement indisponible sur ce domaine.',
    'auth/operation-not-allowed': 'Cette méthode de connexion est temporairement indisponible.',
    'auth/network-request-failed': 'Connexion réseau indisponible.',
    'auth/account-exists-with-different-credential': 'Connecte-toi avec la méthode déjà utilisée pour cette adresse.',
  };
  const errorMessage = (error) => messages[error.code] || error.appMessage || 'La demande a échoué. Réessaie plus tard.';
  const selectedAvatar = () => Number(document.querySelector('#avatars button.active')?.dataset.avatar || 0);
  const cleanName = (value) => {
    const name = value.trim();
    if (name.length >= 2 && name.length <= 20 && !/[\u0000-\u001f\u007f]/.test(name)) return name;
    throw Object.assign(new Error(), { appMessage: 'Choisis un pseudo de 2 à 20 caractères.' });
  };

  function setProfile(value, apply = true) {
    profile = value;
    el('account-title').textContent = value?.name || 'Mon profil';
    el('account-description').textContent = value?.email ||
      (auth?.currentUser && !auth.currentUser.emailVerified ? 'Confirme ton adresse e-mail.' : 'Connecte-toi pour retrouver ton profil.');
    el('account-open').hidden = Boolean(value);
    el('account-tools').hidden = !value;
    if (value && apply && value.name) {
      el('name').value = value.name;
      document.querySelector('#avatars [data-avatar="' + value.avatar + '"]')?.click();
    }
  }

  function render() {
    const unavailable = !auth || initializing || pending;
    const unverified = Boolean(auth?.currentUser && !auth.currentUser.emailVerified);
    el('account-heading').textContent = signup ? 'Créer mon profil' : 'Connexion';
    el('account-name-row').hidden = !signup;
    nameInput.required = signup;
    nameInput.disabled = !signup || unavailable;
    nameInput.minLength = 2;
    emailInput.disabled = unavailable;
    passwordInput.disabled = unavailable;
    passwordInput.minLength = signup ? 10 : 1;
    passwordInput.autocomplete = signup ? 'new-password' : 'current-password';
    el('account-submit').textContent = signup ? 'Créer mon compte' : 'Se connecter';
    el('account-submit').disabled = unavailable;
    el('account-switch').textContent = signup ? 'Déjà un compte ? Se connecter' : 'Pas de compte ? Créer un profil';
    el('account-switch').disabled = unavailable;
    el('account-google').disabled = unavailable;
    el('account-facebook').hidden = true;
    el('account-reset').hidden = signup;
    el('account-reset').disabled = unavailable;
    el('account-resend').hidden = !unverified;
    el('account-resend').disabled = unavailable;
    el('account-social-status').textContent = initializing ? 'Chargement de la connexion…' :
      !auth ? 'Le service de connexion est momentanément indisponible.' : '';
    saveButton.disabled = pending;
    logoutButton.disabled = pending;
  }

  async function requestProfile(user, data, refresh = false) {
    const token = await sdk.getIdToken(user, refresh);
    const response = await fetch('/api/auth/' + (data ? 'profile' : 'me'), {
      method: data ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'omit',
      headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(), { appMessage: result.error, status: response.status });
    return result.profile;
  }

  async function syncProfile(user, refresh = false) {
    const version = ++stateVersion;
    if (!user?.emailVerified) {
      setProfile(null);
      return false;
    }
    try {
      const current = await requestProfile(user, undefined, refresh);
      if (version !== stateVersion || auth.currentUser !== user) return false;
      setProfile(current);
      return true;
    } catch (error) {
      if (version !== stateVersion || auth.currentUser !== user) return false;
      setProfile(null);
      throw error;
    }
  }

  async function finishLogin(user, refresh = false) {
    if (!user.emailVerified) {
      await syncProfile(user);
      inform('Confirme ton adresse e-mail, puis reviens ici.');
      return;
    }
    if (!await syncProfile(user, refresh)) return;
    if (dialog.open) dialog.close();
    window.dispatchEvent(new CustomEvent('game-profile-ready'));
  }

  async function run(operation, onError = (error) => inform(errorMessage(error))) {
    if (!auth || initializing || pending) return;
    pending = true;
    render();
    try {
      await operation();
    } catch (error) {
      onError(error);
    } finally {
      pending = false;
      if (profile && profile.id !== auth.currentUser?.uid) setProfile(null);
      render();
    }
  }

  el('account-open').onclick = () => {
    signup = false;
    nameInput.value = el('name').value;
    const user = auth?.currentUser;
    if (user?.email) emailInput.value = user.email;
    inform(user && !user.emailVerified ? 'Confirme ton adresse e-mail, puis reviens ici.' : '');
    render();
    if (!dialog.open) dialog.showModal();
  };
  el('account-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { passwordInput.value = ''; });
  el('account-switch').onclick = () => {
    signup = !signup;
    passwordInput.value = '';
    inform('');
    render();
  };

  el('account-form').onsubmit = (event) => {
    event.preventDefault();
    void run(async () => {
      const email = emailInput.value.trim();
      const password = passwordInput.value;
      passwordInput.value = '';
      inform('Connexion…');
      if (signup) {
        const name = cleanName(nameInput.value);
        const { user } = await sdk.createUserWithEmailAndPassword(auth, email, password);
        signup = false;
        setProfile(null);
        await sdk.updateProfile(user, { displayName: name, photoURL: config.avatarPrefix + selectedAvatar() });
        await sdk.sendEmailVerification(user, { url: location.origin + '/' });
        inform('Compte créé. Ouvre le lien reçu par e-mail pour confirmer ton adresse.');
      } else {
        const { user } = await sdk.signInWithEmailAndPassword(auth, email, password);
        await finishLogin(user);
      }
    });
  };

  el('account-google').onclick = () => void run(async () => {
    inform('Connexion Google…');
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const { user } = await sdk.signInWithPopup(auth, provider);
    if (!user.emailVerified) {
      setProfile(null);
      await sdk.sendEmailVerification(user, { url: location.origin + '/' });
      inform('Ouvre le lien envoyé à ton adresse Google pour confirmer ton compte.');
      return;
    }
    await finishLogin(user);
  });

  el('account-reset').onclick = () => {
    if (!emailInput.value || !emailInput.checkValidity()) {
      emailInput.reportValidity();
      inform('Indique ton adresse e-mail.');
      return;
    }
    void run(async () => {
      try {
        await sdk.sendPasswordResetEmail(auth, emailInput.value.trim(), { url: location.origin + '/' });
      } catch (error) {
        if (error.code !== 'auth/user-not-found') throw error;
      }
      inform('Si un compte existe, un lien de réinitialisation t’a été envoyé.');
    });
  };

  el('account-resend').onclick = () => void run(async () => {
    const user = auth.currentUser;
    if (!user) return;
    await sdk.reload(user);
    if (user.emailVerified) {
      await finishLogin(user, true);
      return;
    }
    await sdk.sendEmailVerification(user, { url: location.origin + '/' });
    inform('Un nouveau lien de confirmation a été envoyé.');
  });

  function showSaveStatus(message) {
    clearTimeout(saveStatusTimer);
    saveButton.textContent = message;
    saveStatusTimer = setTimeout(() => { saveButton.textContent = 'Enregistrer mon profil'; }, 3000);
  }

  saveButton.onclick = () => void run(async () => {
    const user = auth.currentUser;
    if (!profile || !user) return;
    const current = await requestProfile(user, { name: cleanName(el('name').value), avatar: selectedAvatar() });
    if (auth.currentUser !== user) return;
    setProfile(current, false);
    showSaveStatus('Profil enregistré !');
  }, (error) => showSaveStatus(errorMessage(error)));

  logoutButton.onclick = () => void run(async () => {
    await sdk.signOut(auth);
    ++stateVersion;
    setProfile(null);
    el('name').value = localStorage.getItem('assassins.name') || '';
    document.querySelector('#avatars [data-avatar="0"]')?.click();
  }, (error) => { el('account-description').textContent = errorMessage(error); });

  render();
  try {
    const [app, authentication] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js'),
    ]);
    sdk = authentication;
    auth = sdk.getAuth(app.initializeApp(config.firebase));
    auth.languageCode = 'fr';
    await auth.authStateReady();
    initializing = false;
    sdk.onAuthStateChanged(auth, async (user) => {
      if (pending) return;
      try {
        await syncProfile(user);
      } catch (error) {
        if (error.status === 401 && auth.currentUser === user) {
          await sdk.signOut(auth).catch(() => {});
        } else {
          el('account-description').textContent = errorMessage(error);
        }
      } finally {
        render();
      }
    });
  } catch {
    auth = null;
    initializing = false;
    setProfile(null);
  } finally {
    render();
  }
})();

/* ──────────────────────────────────────────────────────────────
 * Portail employé Pont Noir — logique frontend
 *
 * Architecture : machine à états (vues) + client API + auto-logout
 *
 *   vue-login  →  vue-accueil  →  vue-timer / vue-manuel
 *                                       ↓
 *                                vue-confirmation
 *                                       ↓
 *                                  (auto-logout)
 *
 * ──────────────────────────────────────────────────────────── */

'use strict';

// ============================================================
// ARRONDI QUÉBÉCOIS — au quart d'heure le plus proche,
//                     minimum 15 min pour toute présence non nulle
// ============================================================
//   30 sec → 0.25 h  (minimum)
//   7 min  → 0.25 h  (minimum)
//   22 min → 0.25 h
//   50 min → 0.75 h
//   55 min → 1.00 h
function arrondiQuebec(heures) {
  if (heures <= 0) return 0;
  let arrondi = Math.round(heures * 4) / 4;
  if (arrondi < 0.25) arrondi = 0.25;
  return arrondi;
}

// ============================================================
// État global de l'application
// ============================================================
let CFG = null;
const state = {
  user: null,           // nom de l'employé connecté
  role: null,           // 'employe' | 'gerant'
  pin: null,            // PIN à 4 chiffres (gardé en mémoire pour signer chaque appel)
  activePunch: null,    // { id, start_iso, comment } si en service
  view: 'vue-login',
};

let inactivityTimer = null;
let timerInterval = null;
let countdownTimer = null;

// ============================================================
// INITIALISATION (au chargement de la page)
// ============================================================
window.addEventListener('DOMContentLoaded', async () => {
  CFG = window.PONT_NOIR_CONFIG;
  if (!CFG) {
    alert('Erreur de configuration. Vérifie config.js.');
    return;
  }

  // Indicateur de mode dans le footer
  document.getElementById('mode-info').textContent =
    CFG.MOCK_MODE ? '⚠️ MODE TEST (données locales seulement)' : 'connecté au backend';

  // En mode TEST, ajouter un lien pour voir les données enregistrées
  if (CFG.MOCK_MODE) {
    const link = document.createElement('a');
    link.href = '#';
    link.textContent = '  •  🔍 Voir les données enregistrées';
    link.style.cssText = 'color: #C0392B; text-decoration: underline; cursor: pointer; margin-left: 8px;';
    link.addEventListener('click', (e) => { e.preventDefault(); showMockDataModal(); });
    document.querySelector('footer small').appendChild(link);
  }

  setupEventListeners();
  setupInactivityWatcher();
  await loadEmployeeList();
  showView('vue-login');
});

// ============================================================
// VISUALISEUR DE DONNÉES (mode TEST uniquement)
// ============================================================
function showMockDataModal() {
  const data = JSON.parse(localStorage.getItem('mock_punches') || '[]');

  // Trier par date de début (plus récent d'abord)
  data.sort((a, b) => (b.start_iso || '').localeCompare(a.start_iso || ''));

  // Calcul du total par employé
  const parEmploye = {};
  data.forEach(p => {
    if (!parEmploye[p.name]) parEmploye[p.name] = { total: 0, count: 0 };
    parEmploye[p.name].total += parseFloat(p.duration_h) || 0;
    parEmploye[p.name].count += 1;
  });

  let rows = '';
  data.forEach(p => {
    const fmt = iso => iso ? iso.replace('T', ' ').slice(0, 16) : '<i>—</i>';
    const status = p.status === 'in_progress'
      ? '<span style="color:#2F8F4F">⏱️ en cours</span>'
      : '✅ terminé';
    rows += `<tr style="border-bottom:1px solid #eee">
      <td style="padding:6px 8px"><b>${p.name}</b></td>
      <td style="padding:6px 8px">${fmt(p.start_iso)}</td>
      <td style="padding:6px 8px">${fmt(p.end_iso)}</td>
      <td style="padding:6px 8px;text-align:right"><b>${p.duration_h ? p.duration_h.toFixed(2) + ' h' : '—'}</b></td>
      <td style="padding:6px 8px;font-size:11px">${p.source || ''}</td>
      <td style="padding:6px 8px">${status}</td>
      <td style="padding:6px 8px;font-style:italic;font-size:12px;max-width:200px">${(p.comment || '').replace(/</g,'&lt;')}</td>
    </tr>`;
  });

  let resume = '<table style="width:100%;font-size:13px;margin-bottom:16px"><thead><tr style="background:#f3f3f3"><th style="padding:6px 8px;text-align:left">Employé</th><th style="padding:6px 8px;text-align:right">Quarts</th><th style="padding:6px 8px;text-align:right">Total heures</th></tr></thead><tbody>';
  Object.entries(parEmploye)
    .sort((a, b) => b[1].total - a[1].total)
    .forEach(([nom, v]) => {
      resume += `<tr><td style="padding:4px 8px"><b>${nom}</b></td><td style="padding:4px 8px;text-align:right">${v.count}</td><td style="padding:4px 8px;text-align:right"><b>${v.total.toFixed(2)} h</b></td></tr>`;
    });
  resume += '</tbody></table>';

  const html = `
  <div id="debug-modal" style="position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px">
    <div style="background:white;padding:24px;border-radius:12px;max-width:1100px;max-height:90vh;overflow:auto;width:100%">
      <h3 style="margin-bottom:12px">📊 Données enregistrées (mode TEST)</h3>
      <p style="margin-bottom:16px;color:#666">${data.length} punch(s) au total · stocké(s) dans le navigateur uniquement</p>

      <h4 style="margin:16px 0 8px">Total par employé</h4>
      ${resume}

      <h4 style="margin:16px 0 8px">Détail des punchs (du plus récent au plus ancien)</h4>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead><tr style="background:#f3f3f3">
          <th style="padding:6px 8px;text-align:left">Employé</th>
          <th style="padding:6px 8px;text-align:left">Début</th>
          <th style="padding:6px 8px;text-align:left">Fin</th>
          <th style="padding:6px 8px;text-align:right">Durée</th>
          <th style="padding:6px 8px;text-align:left">Source</th>
          <th style="padding:6px 8px;text-align:left">Statut</th>
          <th style="padding:6px 8px;text-align:left">Commentaire</th>
        </tr></thead>
        <tbody>${rows || '<tr><td colspan="7" style="padding:20px;text-align:center;color:#888">Aucune donnée enregistrée.</td></tr>'}</tbody>
      </table>

      <div style="margin-top:20px;display:flex;gap:8px;flex-wrap:wrap">
        <button onclick="document.getElementById('debug-modal').remove()" style="padding:10px 16px;background:#C9A961;color:#1F1B16;border:none;border-radius:6px;cursor:pointer;font-weight:600">Fermer</button>
        <button id="btn-copy-json" style="padding:10px 16px;background:transparent;color:#666;border:1.5px solid #ccc;border-radius:6px;cursor:pointer">📋 Copier le JSON</button>
        <button id="btn-clear-data" style="padding:10px 16px;background:transparent;color:#C0392B;border:1.5px solid #C0392B;border-radius:6px;cursor:pointer;margin-left:auto">🗑️ Tout effacer (TEST)</button>
      </div>
    </div>
  </div>`;
  document.body.insertAdjacentHTML('beforeend', html);

  document.getElementById('btn-copy-json').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      document.getElementById('btn-copy-json').textContent = '✅ Copié !';
    } catch (e) {
      alert("Impossible de copier (navigateur bloque). Voici le JSON :\n\n" + JSON.stringify(data, null, 2));
    }
  });
  document.getElementById('btn-clear-data').addEventListener('click', () => {
    if (confirm('Effacer TOUTES les données de test ? (irréversible)')) {
      localStorage.removeItem('mock_punches');
      delete window._mockData;
      document.getElementById('debug-modal').remove();
      alert('Données effacées. La page va se recharger.');
      location.reload();
    }
  });
}

// ============================================================
// CLIENT API (avec mode mock pour test sans backend)
// ============================================================
async function apiCall(action, payload = {}) {
  if (CFG.MOCK_MODE) {
    return mockApi(action, payload);
  }
  try {
    // Apps Script : on POST en text/plain pour éviter le preflight CORS
    const res = await fetch(CFG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...payload }),
      redirect: 'follow',
    });
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    return await res.json();
  } catch (err) {
    return { ok: false, error: 'Réseau : ' + err.message };
  }
}

// ============================================================
// CHANGEMENT DE VUE (machine à états visuelle)
// ============================================================
function showView(id) {
  document.querySelectorAll('.vue').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  state.view = id;

  // Bandeau utilisateur
  const userBar = document.getElementById('user-bar');
  if (id === 'vue-login') {
    userBar.classList.add('hidden');
  } else {
    userBar.classList.remove('hidden');
  }

  // Réinitialiser le timer d'inactivité à chaque changement
  resetInactivityTimer();
}

// ============================================================
// CHARGER LA LISTE DES EMPLOYÉS (pour le dropdown)
// ============================================================
async function loadEmployeeList() {
  const res = await apiCall('list_employees');
  const sel = document.getElementById('select-employe');
  sel.innerHTML = '';

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '— Choisis ton nom —';
  sel.appendChild(placeholder);

  if (!res.ok) {
    placeholder.textContent = '⚠️ Erreur de chargement';
    return;
  }
  res.employees.forEach(e => {
    const opt = document.createElement('option');
    opt.value = e.name;
    opt.textContent = e.name;
    opt.dataset.role = e.role;
    sel.appendChild(opt);
  });
}

// ============================================================
// LOGIN
// ============================================================
async function handleLogin() {
  const name = document.getElementById('select-employe').value;
  const pin = document.getElementById('input-pin').value.trim();

  if (!name) return showError('login-erreur', 'Choisis ton nom dans la liste.');
  if (!/^\d{4}$/.test(pin)) return showError('login-erreur', 'Ton NIP doit avoir 4 chiffres.');

  setBusy('btn-login', true);
  const res = await apiCall('login', { name, pin });
  setBusy('btn-login', false);

  if (!res.ok) {
    return showError('login-erreur', res.error || 'NIP invalide.');
  }

  state.user = res.name;
  state.role = res.role;
  state.pin = pin;
  document.getElementById('user-name').textContent = res.name +
    (res.role === 'gerant' ? ' (gérant)' : '');
  document.getElementById('input-pin').value = '';
  document.getElementById('login-erreur').classList.add('hidden');

  // Sécurité : repartir avec des champs vides à chaque login
  resetFormFields();

  await routerApresLogin();
}

// ============================================================
// ROUTAGE PAR RÔLE après login
// ============================================================
async function routerApresLogin() {
  if (state.role === 'gerant') {
    document.getElementById('gerant-titre').textContent = 'Bonjour ' + state.user;
    showView('vue-gerant');
    await chargerToutGerant();
    demarrerAutoRefresh();
  } else {
    await loadAccueil();
  }
}

// ============================================================
// ACCUEIL : on vérifie si un quart est déjà en cours
// ============================================================
async function loadAccueil() {
  // Salutation contextuelle selon l'heure
  const heure = new Date().getHours();
  let salutation;
  if (heure < 11) salutation = 'Bon matin';
  else if (heure < 17) salutation = 'Salut';
  else if (heure < 21) salutation = 'Bonsoir';
  else salutation = 'Belle soirée';

  document.getElementById('accueil-titre').textContent = `${salutation} ${state.user} 👋`;

  const activeRes = await apiCall('get_active', { name: state.user, pin: state.pin });
  if (activeRes.ok && activeRes.active) {
    state.activePunch = activeRes.active;
    document.getElementById('accueil-sous').textContent = 'Tu es présentement en service.';
    showView('vue-timer');
    startTimerDisplay();
  } else {
    state.activePunch = null;
    document.getElementById('accueil-sous').textContent = 'Prêt à pointer ton prochain quart ?';
    showView('vue-accueil');
    loadMyWeek();
  }
}

// ============================================================
// CHARGEMENT DES HEURES DE LA SEMAINE
// ============================================================
async function loadMyWeek() {
  const div = document.getElementById('mes-heures');
  div.innerHTML = '<div class="loader">Chargement…</div>';
  const res = await apiCall('get_my_week', { name: state.user, pin: state.pin });
  if (!res.ok) {
    div.innerHTML = '<div class="loader">Erreur de chargement — réessaie dans quelques secondes.</div>';
    return;
  }
  // Affichage du dernier quart (H)
  if (res.entries.length > 0) {
    const dernier = [...res.entries].sort((a,b) => (b.start_iso||'').localeCompare(a.start_iso||''))[0];
    const sd = new Date(dernier.start_iso);
    const ed = new Date(dernier.end_iso);
    const dateStr = sd.toLocaleDateString('fr-CA', { weekday: 'long', day: '2-digit', month: 'long' });
    const heureStr = `${sd.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })} → ${ed.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })}`;
    document.getElementById('dernier-quart-detail').textContent = `${dateStr} · ${heureStr} (${dernier.duration_h.toFixed(2)} h)`;
    document.getElementById('dernier-quart-bloc').classList.remove('hidden');
  } else {
    document.getElementById('dernier-quart-bloc').classList.add('hidden');
  }

  const total = res.total_h.toFixed(2);
  let html = `<div class="semaine-total">${total} h</div>`;
  if (res.entries.length === 0) {
    html += '<div class="semaine-detail" style="text-align:center;padding:12px 0">' +
      '✨ <b>C\'est ta première fois</b> ou tu n\'as pas encore travaillé cette semaine.<br>' +
      '<span style="color:var(--texte-pale);font-size:13px">Démarre ton premier quart avec le bouton vert ci-dessus 👆</span>' +
      '</div>';
  } else {
    html += '<div class="semaine-detail">';
    res.entries.forEach(e => {
      const dateStr = new Date(e.start_iso).toLocaleDateString('fr-CA', {
        weekday: 'short', day: '2-digit', month: 'short',
      });
      html += `<div class="semaine-entree"><span>${dateStr}</span><span><b>${e.duration_h.toFixed(2)} h</b></span></div>`;
    });
    html += '</div>';
  }
  div.innerHTML = html;
}

// ============================================================
// TIMER : démarrage et affichage
// ============================================================
function startTimerDisplay() {
  const startTime = new Date(state.activePunch.start_iso);
  const display = document.getElementById('timer-affichage');
  const debutLabel = document.getElementById('timer-debut');

  debutLabel.textContent = 'Quart démarré à ' +
    startTime.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });

  function tick() {
    const elapsed = (Date.now() - startTime) / 1000;
    const h = Math.floor(elapsed / 3600);
    const m = Math.floor((elapsed % 3600) / 60);
    const s = Math.floor(elapsed % 60);
    display.textContent =
      String(h).padStart(2, '0') + ':' +
      String(m).padStart(2, '0') + ':' +
      String(s).padStart(2, '0');
  }
  tick();
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(tick, 1000);
}

async function handleStartPunch() {
  setBusy('btn-mode-timer', true);
  const res = await apiCall('start_punch', { name: state.user, pin: state.pin, comment: '' });
  setBusy('btn-mode-timer', false);
  if (!res.ok) return alert(res.error || 'Erreur');
  state.activePunch = res.punch;
  showView('vue-timer');
  startTimerDisplay();
}

async function handlePausePunch() {
  // Confirmation
  const ok = confirm(
    '⏸ Mettre ton quart en pause ?\n\n' +
    'Ton heure d\'arrêt sera enregistrée maintenant. ' +
    'Le temps de pause n\'est pas payé.\n\n' +
    'Tu pourras redémarrer un nouveau quart à ton retour.'
  );
  if (!ok) return;

  setBusy('btn-pause-timer', true);
  const heureNow = new Date().toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
  const commentExistant = document.getElementById('input-commentaire').value.trim();
  const commentaireFinal = commentExistant
    ? `[Pause à ${heureNow}] ${commentExistant}`
    : `[Pause à ${heureNow}]`;

  const res = await apiCall('stop_punch', {
    name: state.user, pin: state.pin, comment: commentaireFinal,
  });
  setBusy('btn-pause-timer', false);
  if (!res.ok) return alert(res.error || 'Une erreur est survenue. Réessaie.');
  if (timerInterval) clearInterval(timerInterval);

  state.activePunch = null;
  // Retour direct à l'accueil (pas de countdown auto-logout)
  await loadAccueil();
}

async function handleDeconnexionTimer() {
  const ok = confirm(
    '👋 Te déconnecter pendant ton quart ?\n\n' +
    'Ton timer continue de tourner côté serveur. ' +
    'Tu pourras te reconnecter plus tard (sur n\'importe quel appareil) ' +
    'et reprendre exactement où tu as laissé.'
  );
  if (!ok) return;
  if (timerInterval) clearInterval(timerInterval);
  logout();
}

async function handleStopPunch() {
  // Confirmation si quart court (< 5 min) — protection anti-clic accidentel
  if (state.activePunch && state.activePunch.start_iso) {
    const elapsedMin = (Date.now() - new Date(state.activePunch.start_iso)) / 60000;
    if (elapsedMin < 5) {
      const min = Math.max(1, Math.floor(elapsedMin));
      const ok = confirm(
        `Tu n'as travaillé que ~${min} minute(s).\n\n` +
        `(Sera arrondi à 15 min minimum selon la norme.)\n\n` +
        `Es-tu sûr de vouloir arrêter ton quart ?`
      );
      if (!ok) return;
    }
  }

  setBusy('btn-stop-timer', true);
  const comment = document.getElementById('input-commentaire').value.trim();
  const photoData = await getPhotoData('input-photo');

  const res = await apiCall('stop_punch', {
    name: state.user, pin: state.pin, comment, photo_data: photoData,
  });
  setBusy('btn-stop-timer', false);
  if (!res.ok) return alert(res.error || 'Une erreur est survenue. Réessaie.');
  if (timerInterval) clearInterval(timerInterval);

  showConfirmation(`✨ ${res.punch.duration_h.toFixed(2)} h enregistrées. Bonne fin de quart !`);
}

// ============================================================
// SAISIE MANUELLE
// ============================================================
function setupManualEntry() {
  // Date par défaut = aujourd'hui
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('input-date').value = today;
  document.getElementById('input-debut').value = '';
  document.getElementById('input-fin').value = '';
  document.getElementById('input-commentaire-manuel').value = '';
  document.getElementById('input-photo-manuel').value = '';
  document.getElementById('apercu-photo-manuel').innerHTML = '';
  document.getElementById('manuel-erreur').classList.add('hidden');
  updateDureeCalcul();
}

function updateDureeCalcul() {
  const debut = document.getElementById('input-debut').value;
  const fin = document.getElementById('input-fin').value;
  const div = document.getElementById('duree-calcul');
  if (!debut || !fin) {
    div.classList.add('vide');
    return;
  }
  const [hd, md] = debut.split(':').map(Number);
  const [hf, mf] = fin.split(':').map(Number);
  let mins = (hf * 60 + mf) - (hd * 60 + md);
  if (mins <= 0) mins += 24 * 60; // quart de nuit

  const hReelles = mins / 60;
  const hPayees = arrondiQuebec(hReelles);
  const ecart = Math.abs(hReelles - hPayees);

  // Format : « 4h35 réel → 4h30 payé (arrondi 1/4 h) »
  const fmtHmin = (h) => {
    const totMin = Math.round(h * 60);
    const hh = Math.floor(totMin / 60);
    const mm = totMin % 60;
    return mm === 0 ? `${hh} h` : `${hh} h ${String(mm).padStart(2, '0')}`;
  };

  let txt = `<b>Payé : ${hPayees.toFixed(2)} h</b> (${fmtHmin(hPayees)})`;
  if (ecart > 0.01) {
    txt += `<br><small style="color:#6B6157">Réel : ${fmtHmin(hReelles)} → arrondi au quart d'heure</small>`;
  }
  div.innerHTML = txt;
  div.classList.remove('vide');
}

async function handleManualSubmit() {
  const date = document.getElementById('input-date').value;
  const debut = document.getElementById('input-debut').value;
  const fin = document.getElementById('input-fin').value;
  if (!date || !debut || !fin) {
    return showError('manuel-erreur', 'Date, début et fin sont requis.');
  }

  // Construire les ISO strings (locale → UTC géré par Date)
  const startDate = new Date(`${date}T${debut}:00`);
  let endDate = new Date(`${date}T${fin}:00`);
  if (endDate <= startDate) {
    // Quart traversant minuit
    endDate = new Date(endDate.getTime() + 24 * 3600 * 1000);
  }

  const comment = document.getElementById('input-commentaire-manuel').value.trim();
  const photoData = await getPhotoData('input-photo-manuel');

  setBusy('btn-soumettre-manuel', true);
  const res = await apiCall('manual_entry', {
    name: state.user, pin: state.pin,
    start_iso: startDate.toISOString(),
    end_iso: endDate.toISOString(),
    comment, photo_data: photoData,
  });
  setBusy('btn-soumettre-manuel', false);

  if (!res.ok) return showError('manuel-erreur', res.error || 'Erreur');
  showConfirmation(`${res.punch.duration_h.toFixed(2)} h enregistrées (saisie manuelle)`);
}

// ============================================================
// PHOTOS (capture + redimensionnement avant envoi)
// ============================================================
function setupPhotoPreview(inputId, previewId) {
  document.getElementById(inputId).addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const div = document.getElementById(previewId);
    const reader = new FileReader();
    reader.onload = () => { div.innerHTML = `<img src="${reader.result}" alt="aperçu">`; };
    reader.readAsDataURL(file);
  });
}

async function getPhotoData(inputId) {
  const file = document.getElementById(inputId).files[0];
  if (!file) return null;
  return await resizeImage(file, 1024);
}

function resizeImage(file, maxDim) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * ratio);
        h = Math.round(h * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// ============================================================
// AUTO-LOGOUT (5 min d'inactivité par défaut)
// ============================================================
function setupInactivityWatcher() {
  ['click', 'keypress', 'touchstart', 'scroll', 'input'].forEach(evt => {
    document.addEventListener(evt, () => resetInactivityTimer(), { passive: true });
  });
}

function resetInactivityTimer() {
  if (inactivityTimer) clearTimeout(inactivityTimer);
  // Pas de déconnexion sur :
  //   - login (rien à protéger)
  //   - vue-timer (employé en service, normal)
  //   - vue-gerant (le gérant utilise le dashboard pendant des longues sessions)
  if (state.view === 'vue-login' || state.view === 'vue-timer' || state.view === 'vue-gerant') return;

  inactivityTimer = setTimeout(() => {
    logout();
  }, CFG.INACTIVITY_TIMEOUT_SEC * 1000);
}

function resetFormFields() {
  // Vide TOUS les champs de texte / fichier / aperçu pour éviter
  // qu'un employé voie les saisies du précédent sur un appareil partagé.
  ['input-commentaire', 'input-commentaire-manuel',
   'input-photo', 'input-photo-manuel',
   'input-debut', 'input-fin', 'input-date'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  ['apercu-photo', 'apercu-photo-manuel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  const dc = document.getElementById('duree-calcul');
  if (dc) dc.classList.add('vide');
  document.querySelectorAll('.erreur').forEach(e => e.classList.add('hidden'));
  document.querySelectorAll('details.optionnel').forEach(d => d.open = false);
}

function logout() {
  state.user = null;
  state.role = null;
  state.pin = null;
  state.activePunch = null;
  if (timerInterval) clearInterval(timerInterval);
  if (countdownTimer) clearInterval(countdownTimer);
  arreterAutoRefresh();
  resetFormFields();
  document.getElementById('input-pin').value = '';
  document.getElementById('select-employe').value = '';
  document.getElementById('login-erreur').classList.add('hidden');
  showView('vue-login');
}

// ============================================================
// CONFIRMATION + COMPTE À REBOURS
// ============================================================
function showConfirmation(message) {
  document.getElementById('confirmation-detail').textContent = message;
  showView('vue-confirmation');
  let n = 5;
  document.getElementById('compte-rebours').textContent = n;
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = setInterval(() => {
    n--;
    document.getElementById('compte-rebours').textContent = n;
    if (n <= 0) {
      clearInterval(countdownTimer);
      logout();
    }
  }, 1000);
}

// ============================================================
// HELPERS UI
// ============================================================
function showError(elId, msg) {
  const el = document.getElementById(elId);
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 5000);
}

function setBusy(btnId, busy) {
  const btn = document.getElementById(btnId);
  if (busy) {
    btn.dataset.originalText = btn.textContent;
    btn.textContent = '⏳ …';
    btn.disabled = true;
  } else {
    if (btn.dataset.originalText) btn.textContent = btn.dataset.originalText;
    btn.disabled = false;
  }
}

// ============================================================
// CONFIGURATION DES ÉCOUTEURS
// ============================================================
function setupEventListeners() {
  document.getElementById('btn-login').addEventListener('click', handleLogin);
  document.getElementById('input-pin').addEventListener('keypress', e => {
    if (e.key === 'Enter') handleLogin();
  });
  document.getElementById('btn-logout').addEventListener('click', logout);

  // Aide
  document.getElementById('btn-aide').addEventListener('click', ouvrirAide);
  document.getElementById('btn-aide-fermer').addEventListener('click', fermerAide);
  document.getElementById('modale-aide').addEventListener('click', (e) => {
    if (e.target.id === 'modale-aide') fermerAide();
  });

  document.getElementById('btn-mode-timer').addEventListener('click', handleStartPunch);
  document.getElementById('btn-mode-manuel').addEventListener('click', () => {
    setupManualEntry();
    showView('vue-manuel');
  });

  document.getElementById('btn-stop-timer').addEventListener('click', handleStopPunch);
  document.getElementById('btn-pause-timer').addEventListener('click', handlePausePunch);
  document.getElementById('btn-deconnexion-timer').addEventListener('click', handleDeconnexionTimer);
  document.getElementById('btn-soumettre-manuel').addEventListener('click', handleManualSubmit);
  document.getElementById('btn-retour-accueil').addEventListener('click', () => {
    showView('vue-accueil');
    loadMyWeek();
  });

  ['input-debut', 'input-fin'].forEach(id =>
    document.getElementById(id).addEventListener('input', updateDureeCalcul)
  );

  setupPhotoPreview('input-photo', 'apercu-photo');
  setupPhotoPreview('input-photo-manuel', 'apercu-photo-manuel');

  document.getElementById('btn-rester').addEventListener('click', () => {
    if (countdownTimer) clearInterval(countdownTimer);
    loadAccueil();
  });

  // ──────── Écouteurs vue gérant ────────
  document.getElementById('btn-refresh').addEventListener('click', () => chargerToutGerant());
  // Sélecteur de semaine
  document.getElementById('btn-semaine-prec').addEventListener('click', () => navigerSemaine(-7));
  document.getElementById('btn-semaine-suiv').addEventListener('click', () => navigerSemaine(7));
  document.getElementById('btn-semaine-now').addEventListener('click', () => {
    setSemaineSelectionnee(ymd(dimancheDe(new Date())));
    chargerToutGerant();
  });
  document.getElementById('input-semaine-jour').addEventListener('change', (e) => {
    if (!e.target.value) return;
    const d = new Date(e.target.value + 'T00:00:00');
    setSemaineSelectionnee(ymd(dimancheDe(d)));
    chargerToutGerant();
  });
  document.querySelectorAll('.onglet').forEach(o => {
    o.addEventListener('click', () => changerOnglet(o.dataset.onglet));
  });
  // Modale d'édition
  document.getElementById('btn-modale-annuler').addEventListener('click', fermerModaleEdition);
  document.getElementById('btn-modale-sauver').addEventListener('click', sauverEditionPunch);
  document.getElementById('btn-modale-supprimer').addEventListener('click', supprimerPunch);
  // Saisie manuelle pour un autre
  ['input-target-debut', 'input-target-fin'].forEach(id =>
    document.getElementById(id).addEventListener('input', updateDureeTargetCalcul)
  );
  document.getElementById('btn-target-soumettre').addEventListener('click', soumettreSaisieTarget);
  // Export — 2 formats
  document.getElementById('btn-export-sommaire').addEventListener('click', () => lancerExport('summary'));
  document.getElementById('btn-export-detail').addEventListener('click', () => lancerExport('detail'));
}

// ============================================================
// VUE GÉRANT — Dashboard temps réel + édition + export
// ============================================================
let autoRefreshTimer = null;
let fraicheurTimer = null;
let derniereMAJ = null;
let dernierePunchData = [];     // cache pour la modale d'édition
let semaineSelectionnee = null;  // dimanche YYYY-MM-DD de la semaine choisie

// ──────── Helpers de semaine (dimanche → samedi) ────────
function dimancheDe(date) {
  // Retourne le dimanche de la semaine contenant 'date' (objet Date, à minuit local)
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}
function ymd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const j = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${j}`;
}
function libelleSemaine(weekStartStr) {
  const ws = new Date(weekStartStr + 'T00:00:00');
  const we = new Date(ws);
  we.setDate(ws.getDate() + 6); // samedi
  const fmt = (d) => d.toLocaleDateString('fr-CA', { weekday: 'short', day: '2-digit', month: 'short' });
  return `${fmt(ws)} → ${fmt(we)}`;
}
function setSemaineSelectionnee(weekStartStr) {
  semaineSelectionnee = weekStartStr;
  document.getElementById('input-semaine-jour').value = weekStartStr;
  const lib = libelleSemaine(weekStartStr);
  document.getElementById('semaine-libelle').textContent = lib;
  document.getElementById('export-semaine-texte').textContent = lib;
}
function navigerSemaine(deltaJours) {
  const ws = new Date(semaineSelectionnee + 'T00:00:00');
  ws.setDate(ws.getDate() + deltaJours);
  setSemaineSelectionnee(ymd(dimancheDe(ws)));
  chargerToutGerant();
}

function demarrerAutoRefresh() {
  arreterAutoRefresh();
  // Auto-refresh toutes les 30 sec
  autoRefreshTimer = setInterval(() => {
    if (state.view === 'vue-gerant') chargerToutGerant();
  }, 30000);
  // Indicateur de fraîcheur — mise à jour chaque seconde
  fraicheurTimer = setInterval(updateIndicateurFraicheur, 1000);
}
function arreterAutoRefresh() {
  if (autoRefreshTimer) clearInterval(autoRefreshTimer);
  if (fraicheurTimer) clearInterval(fraicheurTimer);
  autoRefreshTimer = null;
  fraicheurTimer = null;
}

function updateIndicateurFraicheur() {
  if (!derniereMAJ) return;
  const ind = document.getElementById('indicateur-fraicheur');
  if (!ind) return;
  const sec = Math.floor((Date.now() - derniereMAJ) / 1000);
  let texte, classe;
  if (sec < 5)        { texte = "Mis à jour à l'instant"; classe = 'frais'; }
  else if (sec < 35)  { texte = `Mis à jour il y a ${sec}s`; classe = 'frais'; }
  else if (sec < 90)  { texte = `Mis à jour il y a ${sec}s`; classe = 'tiede'; }
  else                { texte = `⚠️ Mis à jour il y a ${Math.floor(sec/60)} min`; classe = 'vieux'; }
  ind.textContent = texte;
  ind.className = classe;
}

async function chargerToutGerant() {
  // Initialiser la semaine sélectionnée si pas encore fait
  if (!semaineSelectionnee) {
    setSemaineSelectionnee(ymd(dimancheDe(new Date())));
  }

  // Charge en parallèle toutes les sections, toutes filtrées par la semaine sélectionnée
  const [actifs, semaine, punchs] = await Promise.all([
    apiCall('admin_list_active', { name: state.user, pin: state.pin }),
    apiCall('admin_week_summary', { name: state.user, pin: state.pin, week_start: semaineSelectionnee }),
    apiCall('admin_list_punches', { name: state.user, pin: state.pin, week_start: semaineSelectionnee }),
  ]);
  derniereMAJ = Date.now();
  updateIndicateurFraicheur();

  rendreActifs(actifs);
  rendreSemaine(semaine);
  rendrePunchs(punchs);

  // Charger aussi le dropdown de l'onglet « Saisir »
  await peuplerDropdownTarget();
  // Date par défaut pour la saisie manuelle = aujourd'hui
  const today = ymd(new Date());
  if (!document.getElementById('input-target-date').value) {
    document.getElementById('input-target-date').value = today;
  }
}

function rendreActifs(res) {
  const div = document.getElementById('liste-actifs');
  const badge = document.getElementById('badge-actifs');
  if (!res.ok) {
    div.innerHTML = `<div class="erreur">${res.error || 'Erreur'}</div>`;
    badge.textContent = '?';
    return;
  }
  badge.textContent = res.active.length;
  if (res.active.length === 0) {
    div.innerHTML = '<div class="aucun-actif">Personne en service en ce moment</div>';
    return;
  }
  let html = '';
  res.active.forEach(p => {
    const start = new Date(p.start_iso);
    const startStr = start.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
    const dureeStr = p.elapsed_h ? `${p.elapsed_h.toFixed(2)} h` : '—';
    html += `
    <div class="carte-actif">
      <div>
        <div class="nom">${escapeHtml(p.name)}</div>
        <div class="info-quart">démarré à ${startStr}${p.comment ? ' · ' + escapeHtml(p.comment) : ''}</div>
      </div>
      <div class="duree">${dureeStr}</div>
    </div>`;
  });
  div.innerHTML = html;
}

function rendreSemaine(res) {
  const div = document.getElementById('tableau-semaine');
  if (!res.ok) {
    div.innerHTML = `<div class="erreur">${res.error || 'Erreur'}</div>`;
    return;
  }
  // Ne montrer que les employés (pas les autres gérants) avec un total > 0 ou role employe
  const lignes = res.employees.filter(e => e.role === 'employe' || e.total > 0);

  let html = `<div style="margin-bottom:8px;color:var(--texte-pale);font-size:13px">
    Semaine du <b>${res.week_start}</b> au <b>${formatDateMinusOne(res.week_end)}</b>
  </div>`;
  html += '<table class="tableau-admin"><thead><tr><th>Employé</th>';
  ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'].forEach(j => {
    html += `<th class="num">${j}</th>`;
  });
  html += '<th class="num">Total</th></tr></thead><tbody>';

  let grandTotal = 0;
  lignes.sort((a, b) => b.total - a.total).forEach(e => {
    grandTotal += e.total;
    html += `<tr><td><b>${escapeHtml(e.name)}</b></td>`;
    ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].forEach(j => {
      const v = e.jours[j];
      html += v > 0
        ? `<td class="num">${v.toFixed(2)}</td>`
        : '<td class="num vide">—</td>';
    });
    html += `<td class="num total">${e.total.toFixed(2)}</td></tr>`;
  });
  html += `<tr><td><b>TOTAL</b></td><td colspan="7" class="num total">${grandTotal.toFixed(2)} h</td></tr>`;
  html += '</tbody></table>';
  div.innerHTML = html;
}

function rendrePunchs(res) {
  const div = document.getElementById('liste-punchs');
  if (!res.ok) {
    div.innerHTML = `<div class="erreur">${res.error || 'Erreur'}</div>`;
    return;
  }
  dernierePunchData = res.punches;

  let html = `<div style="margin-bottom:8px;color:var(--texte-pale);font-size:13px">
    <b>${res.punches.length}</b> punch(s) de la semaine du <b>${libelleSemaine(semaineSelectionnee)}</b>
  </div>`;

  if (res.punches.length === 0) {
    html += '<div class="aucun-actif">Aucun punch enregistré pour cette semaine.</div>';
    div.innerHTML = html;
    return;
  }

  html += '<table class="tableau-admin"><thead><tr>';
  html += '<th>Employé</th><th>Date</th><th>Début</th><th>Fin</th><th class="num">Heures</th><th>Source</th><th>Commentaire</th><th>Actions</th>';
  html += '</tr></thead><tbody>';

  res.punches.forEach(p => {
    const startD = p.start_iso ? new Date(p.start_iso) : null;
    const endD   = p.end_iso ? new Date(p.end_iso) : null;
    const dateStr = startD ? startD.toLocaleDateString('fr-CA', { weekday: 'short', day: '2-digit', month: 'short' }) : '—';
    const heuresStart = startD ? startD.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }) : '—';
    const heuresEnd = endD ? endD.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }) : (p.status === 'in_progress' ? '<i>en cours</i>' : '—');
    const sourceClass = p.source ? `source-tag ${p.source}` : 'source-tag';
    html += `<tr>
      <td><b>${escapeHtml(p.name)}</b></td>
      <td>${dateStr}</td>
      <td>${heuresStart}</td>
      <td>${heuresEnd}</td>
      <td class="num"><b>${p.duration_h ? p.duration_h.toFixed(2) : '—'}</b></td>
      <td><span class="${sourceClass}">${p.source || '?'}</span></td>
      <td style="font-size:11px;color:var(--texte-pale);max-width:200px">${escapeHtml((p.comment || '').slice(0, 60))}</td>
      <td>
        <button class="btn-edit" data-id="${p.id}">✏️</button>
      </td>
    </tr>`;
  });
  html += '</tbody></table>';
  div.innerHTML = html;

  // Brancher les boutons d'édition
  div.querySelectorAll('.btn-edit').forEach(btn => {
    btn.addEventListener('click', () => ouvrirModaleEdition(btn.dataset.id));
  });
}

// ──────── Modale d'édition ────────
function ouvrirModaleEdition(id) {
  const punch = dernierePunchData.find(p => p.id === id);
  if (!punch) return alert('Punch introuvable');

  const startLocal = punch.start_iso ? toLocalDateTimeInput(punch.start_iso) : '';
  const endLocal   = punch.end_iso   ? toLocalDateTimeInput(punch.end_iso)   : '';

  document.getElementById('modale-edition-corps').innerHTML = `
    <p style="margin-bottom:14px"><b>Employé :</b> ${escapeHtml(punch.name)}
      <span style="color:var(--texte-pale);font-size:12px">(${escapeHtml(punch.id)})</span></p>
    <label>Heure de début</label>
    <input id="edit-start" type="datetime-local" value="${startLocal}">
    <label>Heure de fin</label>
    <input id="edit-end" type="datetime-local" value="${endLocal}">
    <label>Commentaire</label>
    <textarea id="edit-comment" rows="2">${escapeHtml(punch.comment || '')}</textarea>
    <p class="info-petit" style="margin-top:8px">La durée payée sera recalculée automatiquement (arrondi 1/4 h).</p>
  `;
  document.getElementById('modale-edition').classList.remove('hidden');
  document.getElementById('btn-modale-sauver').dataset.id = id;
  document.getElementById('btn-modale-supprimer').dataset.id = id;
}

function fermerModaleEdition() {
  document.getElementById('modale-edition').classList.add('hidden');
}

async function sauverEditionPunch() {
  const id = document.getElementById('btn-modale-sauver').dataset.id;
  const startLocal = document.getElementById('edit-start').value;
  const endLocal   = document.getElementById('edit-end').value;
  const comment    = document.getElementById('edit-comment').value;

  const start_iso = startLocal ? new Date(startLocal).toISOString() : '';
  const end_iso   = endLocal   ? new Date(endLocal).toISOString()   : '';

  const res = await apiCall('admin_edit_punch', {
    name: state.user, pin: state.pin,
    id, start_iso, end_iso, comment,
  });
  if (!res.ok) return alert('Erreur : ' + res.error);
  fermerModaleEdition();
  await chargerToutGerant();
}

async function supprimerPunch() {
  const id = document.getElementById('btn-modale-supprimer').dataset.id;
  if (!confirm('Supprimer ce punch ? (il sera marqué supprimé mais gardé dans l\'historique)')) return;
  const res = await apiCall('admin_delete_punch', { name: state.user, pin: state.pin, id });
  if (!res.ok) return alert('Erreur : ' + res.error);
  fermerModaleEdition();
  await chargerToutGerant();
}

// ──────── Saisie pour un autre employé ────────
async function peuplerDropdownTarget() {
  const sel = document.getElementById('select-target-employe');
  if (sel.options.length > 1) return; // déjà rempli
  const res = await apiCall('list_employees');
  if (!res.ok) return;
  res.employees.filter(e => e.role === 'employe').forEach(e => {
    const opt = document.createElement('option');
    opt.value = e.name;
    opt.textContent = e.name;
    sel.appendChild(opt);
  });
}

function updateDureeTargetCalcul() {
  const debut = document.getElementById('input-target-debut').value;
  const fin = document.getElementById('input-target-fin').value;
  const div = document.getElementById('duree-target-calcul');
  if (!debut || !fin) { div.classList.add('vide'); return; }
  const [hd, md] = debut.split(':').map(Number);
  const [hf, mf] = fin.split(':').map(Number);
  let mins = (hf * 60 + mf) - (hd * 60 + md);
  if (mins <= 0) mins += 24 * 60;
  const hReelles = mins / 60;
  const hPayees = arrondiQuebec(hReelles);
  div.innerHTML = `<b>Payé : ${hPayees.toFixed(2)} h</b>` +
    (Math.abs(hReelles - hPayees) > 0.01 ? ` <small style="color:var(--texte-pale)">(réel ${hReelles.toFixed(2)} h, arrondi 1/4 h)</small>` : '');
  div.classList.remove('vide');
}

async function soumettreSaisieTarget() {
  const target = document.getElementById('select-target-employe').value;
  const date = document.getElementById('input-target-date').value;
  const debut = document.getElementById('input-target-debut').value;
  const fin = document.getElementById('input-target-fin').value;
  const comment = document.getElementById('input-target-commentaire').value;
  const errEl = document.getElementById('target-erreur');
  const okEl = document.getElementById('target-succes');

  errEl.classList.add('hidden');
  okEl.classList.add('hidden');

  if (!target) return showError('target-erreur', 'Choisis un employé');
  if (!date || !debut || !fin) return showError('target-erreur', 'Date, début et fin sont requis');

  const sd = new Date(`${date}T${debut}:00`);
  let ed = new Date(`${date}T${fin}:00`);
  if (ed <= sd) ed = new Date(ed.getTime() + 24 * 3600 * 1000);

  setBusy('btn-target-soumettre', true);
  const res = await apiCall('admin_manual_entry', {
    name: state.user, pin: state.pin,
    target_name: target,
    start_iso: sd.toISOString(),
    end_iso: ed.toISOString(),
    comment,
  });
  setBusy('btn-target-soumettre', false);

  if (!res.ok) return showError('target-erreur', res.error);

  okEl.textContent = `✅ ${res.punch.duration_h.toFixed(2)} h enregistrées pour ${target}`;
  okEl.classList.remove('hidden');
  // Vider les champs heures, garder employé pour saisies multiples
  document.getElementById('input-target-debut').value = '';
  document.getElementById('input-target-fin').value = '';
  document.getElementById('input-target-commentaire').value = '';
  document.getElementById('duree-target-calcul').classList.add('vide');

  await chargerToutGerant();
  setTimeout(() => okEl.classList.add('hidden'), 5000);
}

// ──────── Export CSV (sommaire ou détail) ────────
async function lancerExport(format) {
  if (!semaineSelectionnee) return alert('Sélectionne une semaine en haut de la page');
  const btnId = format === 'detail' ? 'btn-export-detail' : 'btn-export-sommaire';

  setBusy(btnId, true);
  const res = await apiCall('admin_export_week', {
    name: state.user, pin: state.pin, week_start: semaineSelectionnee, format,
  });
  setBusy(btnId, false);

  const div = document.getElementById('export-resultat');
  if (!res.ok) {
    div.innerHTML = `<div class="erreur">${res.error}</div>`;
    return;
  }

  // Télécharger le CSV avec un nom différent selon le format
  const suffix = format === 'detail' ? 'detail' : 'sommaire';
  const filename = `pont-noir-paie-${res.week_start}-${suffix}.csv`;
  const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);

  const desc = format === 'detail' ? 'détail (1 ligne par punch)' : 'sommaire (1 ligne par employé)';
  div.innerHTML = `<div class="info-succes">✅ ${res.rows_count} ligne(s) — <b>${desc}</b> pour la semaine du <b>${libelleSemaine(res.week_start)}</b><br>Fichier téléchargé : <code>${filename}</code></div>`;
}

// ──────── Onglets ────────
function changerOnglet(nom) {
  document.querySelectorAll('.onglet').forEach(o => {
    o.classList.toggle('actif', o.dataset.onglet === nom);
  });
  document.querySelectorAll('.panneau').forEach(p => {
    p.classList.toggle('actif', p.id === 'panneau-' + nom);
  });
}

// ──────── Modale d'aide ────────
function ouvrirAide() {
  const role = state.role || 'employe';
  let titre, corps;

  if (role === 'gerant') {
    titre = 'Mode d\'emploi du tableau de bord gérant';
    corps = `
      <h4>🟢 En service maintenant</h4>
      <p>Vois en temps réel qui est présentement au travail. La durée écoulée s'affiche pour chaque employé.</p>
      <h4>📊 Sommaire de la semaine</h4>
      <p>Tableau récapitulatif des heures de tous les employés, jour par jour. Utilise les boutons ◀ ▶ pour naviguer entre les semaines.</p>
      <h4>📋 Tous les punchs</h4>
      <p>Vois chaque quart enregistré dans la semaine sélectionnée. Clique ✏️ sur un punch pour <b>modifier</b> ses heures, son commentaire, ou pour le <b>supprimer</b>.</p>
      <h4>✏️ Saisir pour un employé</h4>
      <p>Si un employé a marqué ses heures sur papier (ou n'a pas pu pointer), tu peux les saisir à sa place. Choisis l'employé dans le dropdown, entre la date et les heures.</p>
      <h4>💾 Exporter</h4>
      <p><b>Sommaire</b> = 1 ligne par employé avec leur total → utilise pour saisir dans Sage.<br>
         <b>Détail</b> = 1 ligne par punch → pour audit ou enquête.</p>
      <h4>⏱ Arrondi</h4>
      <p>Toutes les durées sont arrondies au quart d'heure (norme québécoise) avec un minimum de 15 min pour toute présence enregistrée.</p>
    `;
  } else {
    titre = 'Comment ça marche ? (en 30 secondes)';
    corps = `
      <h4>1️⃣ Au début de ton quart</h4>
      <p>Choisis ton nom, entre ton NIP, puis appuie sur <b>« Démarrer mon quart »</b> (bouton vert).</p>
      <h4>2️⃣ Pendant ton quart</h4>
      <p>Tu peux fermer la page — le timer continue de tourner. Tu peux ajouter un commentaire ou une photo plus tard.</p>
      <h4>3️⃣ À la fin de ton quart</h4>
      <p>Reconnecte-toi (si déconnecté), puis appuie sur <b>« Arrêter mon quart »</b>. Tes heures sont enregistrées.</p>
      <h4>✏️ Tu as oublié de pointer ?</h4>
      <p>Choisis <b>« Saisir mes heures à la main »</b> et entre ton heure de début et de fin.</p>
      <h4>⏱ Arrondi</h4>
      <p>Tes heures sont arrondies au quart d'heure le plus proche (15 min, 30, 45, 1h…). Minimum 15 min pour toute présence.</p>
      <h4>❓ Tu as un problème ?</h4>
      <p>Parle à ton gérant — il peut corriger ou ajouter un quart pour toi.</p>
    `;
  }
  document.getElementById('aide-titre').textContent = titre;
  document.getElementById('aide-corps').innerHTML = corps;
  document.getElementById('modale-aide').classList.remove('hidden');
}
function fermerAide() {
  document.getElementById('modale-aide').classList.add('hidden');
}

// ──────── Helpers ────────
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function toLocalDateTimeInput(iso) {
  // Convertit un ISO UTC en valeur compatible <input type="datetime-local"> (heure locale, sans Z)
  const d = new Date(iso);
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d - tzOffset).toISOString().slice(0, 16);
}

function formatDateMinusOne(isoDate) {
  // week_end retourne le dimanche suivant — on affiche le samedi qui le précède
  const d = new Date(isoDate + 'T00:00:00');
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

// ============================================================
// MOCK API — pour tester sans backend déployé
// Stocke les données dans localStorage pour persistance.
// ============================================================
function mockApi(action, payload) {
  // Délai simulé (réalisme)
  return new Promise(resolve =>
    setTimeout(() => resolve(_mockApiSync(action, payload)), 250)
  );
}

function _mockState() {
  if (!window._mockData) {
    window._mockData = {
      employees: CFG.MOCK_EMPLOYEES || [],
      punches: JSON.parse(localStorage.getItem('mock_punches') || '[]'),
    };
  }
  return window._mockData;
}
function _mockSave() {
  localStorage.setItem('mock_punches', JSON.stringify(window._mockData.punches));
}

function _mockApiSync(action, payload) {
  const M = _mockState();

  switch (action) {
    case 'ping':
      return { ok: true, version: 'mock', time: new Date().toISOString() };

    case 'list_employees':
      return {
        ok: true,
        employees: M.employees.map(e => ({ name: e.name, role: e.role })),
      };

    case 'login': {
      const emp = M.employees.find(e =>
        e.name.toLowerCase() === (payload.name || '').toLowerCase().trim()
        && e.pin === payload.pin
      );
      if (!emp) return { ok: false, error: 'Mauvais NIP — vérifie avec ton gérant.' };
      return { ok: true, name: emp.name, role: emp.role };
    }

    case 'get_active': {
      const a = M.punches.find(p => p.name === payload.name && p.status === 'in_progress');
      return { ok: true, active: a ? {
        id: a.id, start_iso: a.start_iso, comment: a.comment, row_index: -1
      } : null };
    }

    case 'start_punch': {
      const exist = M.punches.find(p => p.name === payload.name && p.status === 'in_progress');
      if (exist) return { ok: false, error: 'Tu es déjà en service. Recharge la page pour voir ton timer.' };
      const p = {
        id: 'p' + Date.now(),
        name: payload.name,
        start_iso: new Date().toISOString(),
        end_iso: '',
        duration_h: 0,
        comment: payload.comment || '',
        photo_url: payload.photo_data ? '[photo MOCK]' : '',
        source: 'timer',
        status: 'in_progress',
      };
      M.punches.push(p);
      _mockSave();
      return { ok: true, punch: p };
    }

    case 'stop_punch': {
      const a = M.punches.find(p => p.name === payload.name && p.status === 'in_progress');
      if (!a) return { ok: false, error: "Tu n'as pas de quart en cours. Démarre d'abord ton quart." };
      a.end_iso = new Date().toISOString();
      const dureeReelle = (new Date(a.end_iso) - new Date(a.start_iso)) / 3600000;
      a.duration_h = arrondiQuebec(dureeReelle);
      a.status = 'completed';
      if (payload.comment) a.comment = a.comment ? a.comment + ' | ' + payload.comment : payload.comment;
      _mockSave();
      return { ok: true, punch: a };
    }

    case 'manual_entry': {
      const sd = new Date(payload.start_iso);
      const ed = new Date(payload.end_iso);
      if (ed <= sd) return { ok: false, error: "L'heure de fin doit être plus tard que l'heure de début." };
      const p = {
        id: 'm' + Date.now(),
        name: payload.name,
        start_iso: sd.toISOString(),
        end_iso: ed.toISOString(),
        duration_h: arrondiQuebec((ed - sd) / 3600000),
        comment: payload.comment || '',
        photo_url: payload.photo_data ? '[photo MOCK]' : '',
        source: 'manual',
        status: 'completed',
      };
      M.punches.push(p);
      _mockSave();
      return { ok: true, punch: p };
    }

    case 'get_my_week': {
      const now = new Date();
      const dow = now.getDay();
      const ws = new Date(now);
      ws.setDate(now.getDate() - dow);
      ws.setHours(0, 0, 0, 0);
      const we = new Date(ws);
      we.setDate(ws.getDate() + 7);
      const my = M.punches.filter(p =>
        p.name === payload.name &&
        p.status === 'completed' &&
        p.start_iso &&
        new Date(p.start_iso) >= ws &&
        new Date(p.start_iso) < we
      );
      return {
        ok: true,
        week_start: ws.toISOString().slice(0, 10),
        week_end:   we.toISOString().slice(0, 10),
        total_h: Math.round(my.reduce((s, p) => s + p.duration_h, 0) * 100) / 100,
        entries: my.map(p => ({
          date: p.start_iso.slice(0, 10),
          start_iso: p.start_iso,
          end_iso: p.end_iso,
          duration_h: p.duration_h,
          comment: p.comment,
        })),
      };
    }

    // ──────── Endpoints gérant (mock) ────────
    case 'admin_list_active': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const now = new Date();
      const actifs = M.punches
        .filter(p => p.status === 'in_progress')
        .map(p => ({ ...p, elapsed_h: Math.round((now - new Date(p.start_iso)) / 3600000 * 100) / 100 }));
      return { ok: true, active: actifs, server_time: now.toISOString() };
    }
    case 'admin_week_summary': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const ws = _mockWeekStart(payload.week_start);
      const we = new Date(ws); we.setDate(ws.getDate() + 7);
      const jourMap = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      const summary = M.employees.map(e => {
        const jours = { sunday: 0, monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 0 };
        let total = 0;
        M.punches.forEach(p => {
          if (p.name !== e.name || p.status !== 'completed' || !p.start_iso) return;
          const d = new Date(p.start_iso);
          if (d < ws || d >= we) return;
          jours[jourMap[d.getDay()]] += p.duration_h;
          total += p.duration_h;
        });
        Object.keys(jours).forEach(k => jours[k] = Math.round(jours[k] * 100) / 100);
        return { name: e.name, role: e.role, jours, total: Math.round(total * 100) / 100 };
      });
      return {
        ok: true,
        week_start: ws.toISOString().slice(0, 10),
        week_end: we.toISOString().slice(0, 10),
        employees: summary,
      };
    }
    case 'admin_list_punches': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      let pool = [...M.punches].filter(p => payload.include_deleted || p.status !== 'deleted');
      let weekInfo = null;
      if (payload.week_start) {
        const ws = new Date(payload.week_start + 'T00:00:00');
        const we = new Date(ws); we.setDate(ws.getDate() + 7);
        pool = pool.filter(p => {
          if (!p.start_iso) return false;
          const d = new Date(p.start_iso);
          return d >= ws && d < we;
        });
        weekInfo = {
          week_start: ws.toISOString().slice(0, 10),
          week_end: we.toISOString().slice(0, 10),
        };
      }
      pool.sort((a, b) => (b.start_iso || '').localeCompare(a.start_iso || ''));
      const limit = payload.limit || (payload.week_start ? 500 : 50);
      return { ok: true, punches: pool.slice(0, limit), week: weekInfo };
    }
    case 'admin_edit_punch': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const p = M.punches.find(x => x.id === payload.id);
      if (!p) return { ok: false, error: 'Punch introuvable' };
      if (payload.start_iso !== undefined) p.start_iso = payload.start_iso;
      if (payload.end_iso !== undefined)   p.end_iso   = payload.end_iso;
      if (payload.comment !== undefined)   p.comment   = payload.comment;
      if (p.start_iso && p.end_iso) {
        p.duration_h = arrondiQuebec((new Date(p.end_iso) - new Date(p.start_iso)) / 3600000);
        if (p.status === 'in_progress') p.status = 'completed';
      }
      _mockSave();
      return { ok: true, edited_by: payload.name, id: payload.id };
    }
    case 'admin_delete_punch': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const p = M.punches.find(x => x.id === payload.id);
      if (!p) return { ok: false, error: 'Punch introuvable' };
      p.comment = `[supprimé par ${payload.name}] ${p.comment || ''}`;
      p.status = 'deleted';
      _mockSave();
      return { ok: true, deleted_by: payload.name, id: payload.id };
    }
    case 'admin_manual_entry': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const target = M.employees.find(e => e.name.toLowerCase() === (payload.target_name || '').toLowerCase().trim());
      if (!target) return { ok: false, error: 'Employé inconnu' };
      const sd = new Date(payload.start_iso);
      const ed = new Date(payload.end_iso);
      if (ed <= sd) return { ok: false, error: 'Fin doit être après début' };
      const p = {
        id: 'a' + Date.now(),
        name: target.name,
        start_iso: sd.toISOString(),
        end_iso: ed.toISOString(),
        duration_h: arrondiQuebec((ed - sd) / 3600000),
        comment: (payload.comment || '') + ` [saisi par ${payload.name}]`,
        photo_url: '',
        source: 'admin',
        status: 'completed',
      };
      M.punches.push(p);
      _mockSave();
      return { ok: true, punch: p };
    }
    case 'admin_export_week': {
      if (!_mockGerantOk(payload)) return { ok: false, error: 'Cet espace est réservé aux gérants.' };
      const ws = _mockWeekStart(payload.week_start);
      const we = new Date(ws); we.setDate(ws.getDate() + 7);
      const samedi = new Date(we.getTime() - 86400000);
      const wsStr = ws.toISOString().slice(0, 10);
      const weStr = samedi.toISOString().slice(0, 10);
      const format = payload.format || 'summary';
      let rows;

      const fmtTime = iso => new Date(iso).toLocaleTimeString('en-CA', { hour12: false, hour: '2-digit', minute: '2-digit' });

      if (format === 'detail') {
        rows = [['Name', 'Date', 'Start', 'End', 'Hours', 'Source', 'Comment']];
        M.punches.forEach(p => {
          if (p.status !== 'completed' || !p.start_iso) return;
          const d = new Date(p.start_iso);
          if (d < ws || d >= we) return;
          rows.push([
            p.name, d.toISOString().slice(0, 10),
            fmtTime(p.start_iso),
            p.end_iso ? fmtTime(p.end_iso) : '',
            p.duration_h, p.source, p.comment || '',
          ]);
        });
      } else {
        rows = [['Employé', 'Semaine_Début', 'Semaine_Fin', 'Heures', 'Nb_Quarts']];
        M.employees.forEach(emp => {
          const empPunchs = M.punches.filter(p => {
            if (p.name !== emp.name) return false;
            if (p.status !== 'completed' || !p.start_iso) return false;
            const d = new Date(p.start_iso);
            return d >= ws && d < we;
          });
          const total = Math.round(empPunchs.reduce((s, p) => s + (p.duration_h || 0), 0) * 100) / 100;
          rows.push([emp.name, wsStr, weStr, total, empPunchs.length]);
        });
      }

      const csv = rows.map(r => r.map(c => {
        const s = String(c == null ? '' : c);
        return /[,"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',')).join('\n');
      return {
        ok: true,
        week_start: wsStr,
        week_end: we.toISOString().slice(0, 10),
        format, csv, rows_count: rows.length - 1,
      };
    }

    default:
      return { ok: false, error: 'Action inconnue (mock): ' + action };
  }
}

// Helpers mock
function _mockGerantOk(payload) {
  const M = _mockState();
  const e = M.employees.find(x =>
    x.name.toLowerCase() === (payload.name || '').toLowerCase().trim() &&
    x.pin === payload.pin && x.role === 'gerant'
  );
  return !!e;
}
function _mockWeekStart(dateStr) {
  let d;
  if (dateStr) {
    d = new Date(dateStr + 'T00:00:00');
  } else {
    d = new Date();
    d.setHours(0, 0, 0, 0);
  }
  const ws = new Date(d);
  ws.setDate(d.getDate() - d.getDay());
  return ws;
}

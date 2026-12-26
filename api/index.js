const crypto = require('crypto');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1,
  ssl: process.env.DB_NO_SSL ? false : { rejectUnauthorized: false } });
const q = async (sql, args) => (await pool.query(sql, args)).rows;
const CHANNELS = { welcome_channel: 'Salon de bienvenue', leave_channel: 'Salon des départs',
  level_channel: 'Annonces de niveau', log_channel: 'Logs', suggestion_channel: 'Suggestions' };
const ROLES = { auto_role: 'Rôle à l’arrivée', staff_role: 'Rôle staff (tickets)' };
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sign = v => crypto.createHmac('sha256', process.env.WEB_PASSWORD).update(v).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(
  crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

const CSS = `
*{box-sizing:border-box}
:root{--bg:#16171d;--panel:#1f2029;--line:#2e303c;--text:#f2f3f8;--muted:#9a9db0;--accent:#5b6cff}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 Inter,system-ui,sans-serif}
a{color:inherit;text-decoration:none}
.layout{display:grid;grid-template-columns:230px 1fr;min-height:100vh}
aside{background:var(--panel);border-right:1px solid var(--line);padding:20px 14px}
aside b{display:block;padding:0 10px 18px;font-size:1.05rem;overflow-wrap:anywhere}
nav a{display:block;padding:10px 12px;border-radius:8px;color:var(--muted);margin-bottom:2px}
nav a:hover{background:#ffffff0a;color:var(--text)}nav a.on{background:#6366f126;color:#c7c9ff}
main{padding:32px;max-width:960px;width:100%;margin:0 auto}
h1{font-size:1.5rem;margin:0 0 24px}h2{font-size:1rem;margin:0 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:16px;margin-bottom:16px}
.card{display:block;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:20px;margin-bottom:16px}
.grid .card{margin:0}a.card:hover{border-color:var(--accent)}
.stat span{color:var(--muted);font-size:.8rem}.stat strong{display:block;font-size:1.8rem}
label{display:block;color:var(--muted);font-size:.85rem;margin-bottom:14px}
input,select,textarea{width:100%;margin-top:6px;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--text);font:inherit}
input:focus,select:focus,textarea:focus{outline:2px solid var(--accent)}textarea{min-height:110px}
button{padding:10px 18px;border:0;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;cursor:pointer}
button:hover{filter:brightness(1.12)}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
th{color:var(--muted);font-size:.8rem;font-weight:500}
.ok{background:#22c55e1f;border:1px solid #22c55e55;color:#86efac;border-radius:8px;padding:10px 14px;margin-bottom:16px}
.muted{color:var(--muted);font-size:.85rem}
.login{max-width:360px;margin:14vh auto;text-align:center}.login button{width:100%}
aside{position:sticky;top:0;height:100vh;overflow-y:auto}
.icon{width:44px;height:44px;border-radius:14px;background:var(--accent);display:inline-grid;place-items:center;font-weight:700;object-fit:cover;vertical-align:middle;margin-right:10px}
.cat{display:block;padding:16px 12px 6px;font-size:.7rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.hero{background:linear-gradient(120deg,#5b6cff,#8b5cf6);border-radius:16px;padding:28px;margin-bottom:24px}
.hero h2{font-size:1.4rem;margin:0}.module{transition:.2s}.module:hover{transform:translateY(-3px)}
.module p{color:var(--muted);min-height:44px}
.badge{display:inline-block;border-radius:99px;padding:3px 10px;font-size:.75rem;background:#f59e0b22;color:#fbbf24}
.badge.on{background:#22c55e22;color:#4ade80}
.preview{display:flex;gap:12px;white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:700px){aside{position:static;height:auto}.cat{display:none}.layout{display:block}aside{border:0;border-bottom:1px solid var(--line)}
nav{display:flex;overflow-x:auto}nav a{white-space:nowrap}main{padding:18px}}`;

function page(res, body) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(`<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Panneau du bot</title><style>${CSS}</style>${body}`);
}
const redirect = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };
const select = (name, items, current) => `<select name=${name}><option value="">(aucun)</option>${
  Object.entries(items).map(([id, n]) =>
    `<option value=${id}${id === current ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
const NAV = { '': '📊 Vue d’ensemble', config: '⚙️ Salons et rôles', welcome: '👋 Bienvenue',
  levels: '🏆 Niveaux', shop: '🛒 Boutique', warns: '🛡️ Modération', members: '👥 Membres', advanced: '🎚️ Réglages avancés',
  tools: '🧰 Outils', diag: '🩺 Diagnostic' };
const NUMBERS = { xp_min: ['XP minimum par message', 15], xp_max: ['XP maximum par message', 25],
  xp_cooldown: ['Délai entre deux gains (secondes)', 60], xp_voice: ['XP par minute en vocal', 10],
  daily_amount: ['Pièces du /daily', 250], work_amount: ['Pièces du /travail', 80] };
const TOGGLES = { off_welcome: 'Bienvenue', off_levels: 'Niveaux et XP', off_economy: 'Économie' };
const table = (heads, rows) => rows.length ? `<table><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${
  rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`
  : '<p class=muted>Rien pour le moment.</p>';
const icon = m => /^https:\/\/cdn\.discordapp\.com\//.test(m.icon || '')
  ? `<img class=icon src="${esc(m.icon)}" alt="">` : `<span class=icon>${esc([...m.name][0] || '?')}</span>`;
const CATS = { '': 'Général', welcome: 'Modules', warns: 'Gestion', tools: 'Dépannage' };
const level = xp => { let l = 0; while (xp >= 5 * l * l + 50 * l + 100) { xp -= 5 * l * l + 50 * l + 100; l++; } return l; };
const UPSERT = 'INSERT INTO settings VALUES($1,$2,$3) ON CONFLICT(guild,key) DO UPDATE SET value=excluded.value';

module.exports = async (req, res) => {
  if ((process.env.WEB_PASSWORD || '').length < 12) return page(res, '<div class="card login">WEB_PASSWORD trop court.</div>');
  const path = req.url.split('?')[0];
  const form = req.body || {};
  const post = req.method === 'POST';
  if (post && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) {
    res.statusCode = 403; return res.end();
  }
  const cookie = (req.headers.cookie || '').match(/session=(\d+)\.([a-f0-9]+)/);
  const logged = cookie && +cookie[1] > Date.now() && same(cookie[2], sign(cookie[1]));

  if (post && path === '/login') {
    const ip = req.headers['x-real-ip'] || 'inconnu';
    const [{ n }] = await q(
      "SELECT count(*)::int n FROM attempts WHERE ip=$1 AND at > now() - interval '10 minutes'", [ip]);
    if (n >= 5) return page(res, 'Trop d’essais, attends 10 minutes.');
    if (!same(String(form.password || ''), process.env.WEB_PASSWORD)) {
      await q('INSERT INTO attempts(ip) VALUES($1)', [ip]);
      return redirect(res, '/');
    }
    const exp = String(Date.now() + 3600000);
    res.setHeader('Set-Cookie',
      `session=${exp}.${sign(exp)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=3600`);
    return redirect(res, '/');
  }
  if (!logged) return page(res, '<form class="card login" method=post action=/login><h2>🔒 Connexion</h2>' +
    '<input type=password name=password placeholder="Mot de passe" required><button>Entrer</button></form>');

  const [, id, tab = ''] = path.match(/^\/g\/(\d+)(?:\/(\w+))?$/) || [];
  if (!id) {
    const guilds = await q('SELECT guild, data FROM meta', []);
    return page(res, `<main><h1>Tes serveurs</h1><div class=grid>${guilds.map(g =>
      `<a class=card href=/g/${g.guild}><h2>${icon(JSON.parse(g.data))}${esc(JSON.parse(g.data).name)}</h2><span class=muted>Gérer →</span></a>`
    ).join('') || '<p class=muted>Démarre le bot pour voir tes serveurs.</p>'}</div></main>`);
  }
  const [row] = await q('SELECT data FROM meta WHERE guild=$1', [id]);
  if (!row || !Object.prototype.hasOwnProperty.call(NAV, tab)) return redirect(res, '/');
  const meta = JSON.parse(row.data);
  const has = (list, v) => Object.prototype.hasOwnProperty.call(list, v);
  const name = (list, key) => esc((list || {})[key] || key);
  const rewardTables = { levels: ['rewards', 'level', 'Niveau'], shop: ['shop', 'price', 'Prix'] };

  if (post) {
    if (tab === 'config' || tab === 'welcome') {
      for (const [keys, list] of [[CHANNELS, meta.channels], [ROLES, meta.roles]]) {
        for (const key of Object.keys(keys).filter(k => k in form)) {
          if (!form[key]) await q('DELETE FROM settings WHERE guild=$1 AND key=$2', [id, key]);
          else if (has(list, form[key])) await q(UPSERT, [id, key, form[key]]);
        }
      }
      if ('welcome_message' in form) await q(UPSERT, [id, 'welcome_message', String(form.welcome_message).slice(0, 1500)]);
    } else if (rewardTables[tab] && has(meta.roles, form.role) && /^\d{1,7}$/.test(form.value)) {
      const [t, column] = rewardTables[tab];
      await q(`DELETE FROM ${t} WHERE guild=$1 AND role=$2`, [id, form.role]);
      if (+form.value > 0) await q(`INSERT INTO ${t}(guild,role,${column}) VALUES($1,$2,$3)`, [id, form.role, form.value]);
    } else if (tab === 'warns' && /^\d{1,15}$/.test(form.warn)) {
      await q('DELETE FROM warns WHERE guild=$1 AND id=$2', [id, form.warn]);
    } else if (tab === 'advanced') {
      for (const key of Object.keys(NUMBERS)) {
        if (/^\d{1,6}$/.test(form[key])) await q(UPSERT, [id, key, form[key]]);
        else if (form[key] === '') await q('DELETE FROM settings WHERE guild=$1 AND key=$2', [id, key]);
      }
      for (const key of Object.keys(TOGGLES)) {
        if (form[key] === 'off') await q(UPSERT, [id, key, '1']);
        else await q('DELETE FROM settings WHERE guild=$1 AND key=$2', [id, key]);
      }
    } else if (tab === 'members' && has(meta.users || {}, form.user) && /^\d{1,9}$/.test(form.value)
        && ['xp', 'money'].includes(form.kind)) {
      const column = form.kind === 'xp' ? 'xp' : 'balance';
      await q(`INSERT INTO ${form.kind}(guild,"user",${column}) VALUES($1,$2,$3)
ON CONFLICT(guild,"user") DO UPDATE SET ${column}=excluded.${column}`, [id, form.user, form.value]);
    } else if (tab === 'tools' && ['welcome', 'announce', 'tickets'].includes(form.type)
        && (form.type === 'welcome' || has(meta.channels, form.channel))) {
      await q('INSERT INTO actions(guild,type,channel,content) VALUES($1,$2,$3,$4)',
        [id, form.type, form.type === 'welcome' ? null : form.channel, String(form.content || '').slice(0, 1900)]);
    } else return redirect(res, `/g/${id}/${tab}`);
    return redirect(res, `/g/${id}/${tab}?ok`);
  }

  const current = Object.fromEntries((await q('SELECT key, value FROM settings WHERE guild=$1', [id]))
    .map(s => [s.key, s.value]));
  const fields = (keys, list) => Object.entries(keys)
    .map(([key, label]) => `<label>${label}${select(key, list, current[key])}</label>`).join('');
  let html = '';
  if (tab === '') {
    const [s] = await q(`SELECT (SELECT count(*) FROM xp WHERE guild=$1) players,
      (SELECT coalesce(sum(messages),0) FROM xp WHERE guild=$1) messages,
      (SELECT coalesce(sum(balance),0) FROM money WHERE guild=$1) coins,
      (SELECT count(*) FROM warns WHERE guild=$1) warns`, [id]);
    const stats = [['Membres', meta.count ?? '?'], ['Membres avec XP', s.players], ['Messages récompensés', s.messages],
      ['Pièces en circulation', s.coins], ['Avertissements', s.warns]];
    const count = async t => +(await q(`SELECT count(*) n FROM ${t} WHERE guild=$1`, [id]))[0].n;
    const modules = [['welcome', '👋 Bienvenue', 'Carte illustrée à chaque arrivée.', current.welcome_channel],
      ['levels', '🏆 Niveaux', 'XP et rôles de récompense.', await count('rewards')],
      ['shop', '🛒 Boutique', 'Des rôles à acheter avec des pièces.', await count('shop')],
      ['config', '🛡️ Logs', 'Suivi des sanctions.', current.log_channel]];
    html = `<div class=hero><h2>Bienvenue sur ton tableau de bord</h2>Gère ${esc(meta.name)} en quelques clics.</div>
<div class=grid>${stats.map(([l, v]) => `<div class="card stat"><span>${l}</span><strong>${v}</strong></div>`).join('')}</div><h2>Modules</h2><div class=grid>${modules.map(([k, t, d, on]) =>
      `<a class="card module" href=/g/${id}/${k}><h2>${t}</h2><p>${d}</p><span class="badge${on ? ' on' : ''}">${on ? '● Configuré' : 'À configurer'}</span></a>`).join('')}</div>`;
  } else if (tab === 'config') {
    html = `<form method=post><div class=grid><section class=card><h2>Salons</h2>${fields(CHANNELS, meta.channels)}</section>
<section class=card><h2>Rôles</h2>${fields(ROLES, meta.roles)}</section></div><button>Enregistrer</button></form>`;
  } else if (tab === 'welcome') {
    html = `<form method=post class=card><label>Message de bienvenue<textarea name=welcome_message maxlength=1500
placeholder="🎉 Bienvenue {membre} sur {serveur} !">${esc(current.welcome_message || '')}</textarea></label>
<p class=muted>Variables : {membre} {serveur} {nombre}</p><button>Enregistrer</button></form>
<section class=card><h2>Aperçu du message enregistré</h2><div class=preview><span class=icon>🤖</span><div>${esc(
      (current.welcome_message || '🎉 Bienvenue {membre} sur {serveur} ! Tu es notre membre n°{nombre}.')
        .split('{membre}').join('@NouveauMembre').split('{serveur}').join(meta.name).split('{nombre}').join(meta.count ?? '?'))}</div></div></section>`;
  } else if (rewardTables[tab]) {
    const [t, column, label] = rewardTables[tab];
    const rows = await q(`SELECT role, ${column} AS v FROM ${t} WHERE guild=$1 ORDER BY ${column}`, [id]);
    html = `<section class=card><h2>${tab === 'shop' ? 'Rôles en vente' : 'Rôles débloqués'}</h2>${
      table(['Rôle', label], rows.map(r => [name(meta.roles, r.role), r.v]))}</section>
<form method=post class=card><h2>Ajouter ou modifier</h2><label>Rôle${select('role', meta.roles)}</label>
<label>${label} (0 pour retirer)<input type=number name=value min=0 max=1000000 required></label><button>Valider</button></form>`;
    if (tab === 'levels') {
      const top = await q('SELECT "user", xp FROM xp WHERE guild=$1 ORDER BY xp DESC LIMIT 10', [id]);
      html += `<section class=card><h2>Top 10</h2>${table(['#', 'Membre', 'Niveau', 'XP'],
        top.map((r, i) => [i + 1, name(meta.users, r.user), level(+r.xp), r.xp]))}</section>`;
    }
  } else if (tab === 'advanced') {
    html = `<form method=post><div class=grid><section class=card><h2>Modules</h2>${Object.entries(TOGGLES).map(([k, l]) =>
      `<label>${l}<select name=${k}><option value=on>✅ Activé</option><option value=off${current[k] ? ' selected' : ''}>⛔ Désactivé</option></select></label>`).join('')}</section>
<section class=card><h2>Valeurs</h2><p class=muted>Vide = valeur par défaut.</p>${Object.entries(NUMBERS).map(([k, [l, d]]) =>
      `<label>${l}<input type=number min=0 max=999999 name=${k} value="${esc(current[k] || '')}" placeholder=${d}></label>`).join('')}</section></div><button>Enregistrer</button></form>`;
  } else if (tab === 'members') {
    html = `<form method=post class=card><h2>Corriger un membre</h2><label>Membre${select('user', meta.users || {})}</label>
<label>À modifier<select name=kind><option value=xp>XP</option><option value=money>Pièces</option></select></label>
<label>Nouvelle valeur<input type=number name=value min=0 max=999999999 required></label><button>Appliquer</button></form>`;
  } else if (tab === 'tools') {
    const action = (type, title, extra) => `<form method=post class=card><h2>${title}</h2>${extra}<button name=type value=${type}>Lancer</button></form>`;
    const channel = `<label>Salon${select('channel', meta.channels)}</label>`;
    html = action('welcome', '👋 Tester la bienvenue', '<p class=muted>Simule l’arrivée du propriétaire.</p>')
      + action('announce', '📣 Envoyer une annonce', channel + '<label>Message<textarea name=content maxlength=1900 required></textarea></label>')
      + action('tickets', '🎫 Publier le panneau de tickets', channel)
      + '<p class=muted>Le bot exécute la demande sous 10 secondes. En cas d’échec, regarde le Diagnostic après 30 secondes.</p>';
  } else if (tab === 'diag') {
    const age = Math.round(Date.now() / 1000 - (meta.seen || 0));
    html = `<div class=grid><div class="card stat"><span>État du bot</span><strong>${age < 90 ? '🟢 En ligne' : '🔴 Hors ligne'}</strong></div>
<div class="card stat"><span>Latence</span><strong>${+meta.latency || 0} ms</strong></div>
<div class="card stat"><span>Dernier signal</span><strong>${meta.seen ? age + ' s' : 'jamais'}</strong></div></div>
<section class=card><h2>Problèmes détectés</h2>${table(['Problème'], (meta.problems || []).map(x => [esc(x)]))}</section>
<section class=card><h2>Dernières erreurs depuis le démarrage</h2>${table(['Message'], (meta.errors || []).map(x => [esc(x)]))}</section>`;
  } else {
    const warns = await q('SELECT id, "user", moderator, reason FROM warns WHERE guild=$1 ORDER BY id DESC LIMIT 50', [id]);
    html = `<section class=card><h2>Derniers avertissements</h2>${table(['Membre', 'Raison', 'Par', ''],
      warns.map(w => [name(meta.users, w.user), esc(w.reason), name(meta.users, w.moderator),
        `<form method=post><button name=warn value=${w.id}>Supprimer</button></form>`]))}</section>`;
  }
  page(res, `<div class=layout><aside><b>${icon(meta)}${esc(meta.name)}</b><nav>${Object.entries(NAV).map(([k, l]) =>
    `${CATS[k] ? `<span class=cat>${CATS[k]}</span>` : ''}<a class="${k === tab ? 'on' : ''}" href="/g/${id}${k && '/' + k}">${l}</a>`).join('')}<a href=/>↩ Serveurs</a></nav></aside>
<main><h1>${NAV[tab].replace(/^\S+ /, '')}</h1>${req.url.endsWith('?ok') ? '<div class=ok>✓ Enregistré</div>' : ''}${html}</main></div>`);
};

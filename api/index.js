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

function page(res, body) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(`<!doctype html><meta name=viewport content="width=device-width"><style>
body{font-family:sans-serif;background:#1e1f22;color:#eee;max-width:640px;margin:auto;padding:16px}
input,select,textarea,button{width:100%;padding:8px;margin:4px 0 12px;box-sizing:border-box}
a{color:#8ea1ff}</style>${body}`);
}
const redirect = (res, to) => { res.writeHead(303, { Location: to }); res.end(); };
const select = (name, items, current) => `<select name=${name}><option value="">(aucun)</option>${
  Object.entries(items).map(([id, n]) =>
    `<option value=${id}${id === current ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;

module.exports = async (req, res) => {
  if ((process.env.WEB_PASSWORD || '').length < 12) return page(res, 'WEB_PASSWORD trop court.');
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
  if (!logged) return page(res, '<h2>Connexion</h2><form method=post action=/login>' +
    '<input type=password name=password required><button>Entrer</button></form>');

  const id = (path.match(/^\/g\/(\d+)$/) || [])[1];
  if (!id) {
    const guilds = await q('SELECT guild, data FROM meta', []);
    return page(res, '<h2>Tes serveurs</h2>' + guilds.map(g =>
      `<p><a href=/g/${g.guild}>${esc(JSON.parse(g.data).name)}</a></p>`).join(''));
  }
  const [row] = await q('SELECT data FROM meta WHERE guild=$1', [id]);
  if (!row) return redirect(res, '/');
  const meta = JSON.parse(row.data);
  const has = (list, v) => Object.prototype.hasOwnProperty.call(list, v);
  const tables = { rewards: ['level', 'Rôles par niveau'], shop: ['price', 'Boutique (prix)'] };

  if (post) {
    if (form.action === 'settings') {
      for (const [keys, list] of [[CHANNELS, meta.channels], [ROLES, meta.roles]]) {
        for (const key of Object.keys(keys)) {
          const v = form[key] || '';
          if (!v) await q('DELETE FROM settings WHERE guild=$1 AND key=$2', [id, key]);
          else if (has(list, v)) await q('INSERT INTO settings VALUES($1,$2,$3) ON CONFLICT(guild,key) DO UPDATE SET value=excluded.value', [id, key, v]);
        }
      }
      await q("INSERT INTO settings VALUES($1,'welcome_message',$2) ON CONFLICT(guild,key) DO UPDATE SET value=excluded.value",
        [id, String(form.welcome_message || '').slice(0, 1500)]);
    } else if (has(tables, form.action) && has(meta.roles, form.role) && /^\d{1,7}$/.test(form.value)) {
      const table = form.action, column = tables[table][0];
      await q(`DELETE FROM ${table} WHERE guild=$1 AND role=$2`, [id, form.role]);
      if (+form.value > 0) await q(`INSERT INTO ${table}(guild,role,${column}) VALUES($1,$2,$3)`,
        [id, form.role, form.value]);
    }
    return redirect(res, `/g/${id}`);
  }

  const current = Object.fromEntries((await q('SELECT key, value FROM settings WHERE guild=$1', [id]))
    .map(s => [s.key, s.value]));
  let html = `<a href=/>Retour</a><h2>${esc(meta.name)}</h2><form method=post>`;
  for (const [keys, list] of [[CHANNELS, meta.channels], [ROLES, meta.roles]]) {
    for (const [key, label] of Object.entries(keys)) {
      html += `<label>${label}</label>${select(key, list, current[key])}`;
    }
  }
  html += `<label>Message de bienvenue : {membre} {serveur} {nombre}</label>
<textarea name=welcome_message maxlength=1500>${esc(current.welcome_message || '')}</textarea>
<button name=action value=settings>Enregistrer</button></form>`;
  for (const [table, [column, title]] of Object.entries(tables)) {
    const rows = await q(`SELECT role, ${column} AS v FROM ${table} WHERE guild=$1`, [id]);
    html += `<h3>${title}</h3><ul>${rows.map(r => `<li>${esc(meta.roles[r.role] || r.role)} : ${r.v}</li>`).join('')}</ul>
<form method=post>${select('role', meta.roles)}<input type=number name=value min=0 max=1000000 value=0>
<small>0 = retirer</small><button name=action value=${table}>Valider</button></form>`;
  }
  page(res, html);
};

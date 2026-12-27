// Page Boutique : https://ton-site/api/boutique (connexion via /panel)
const crypto = require('crypto');
const { Pool } = require('pg');

const SECRET = process.env.SESSION_SECRET || '';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1,
  ssl: process.env.DB_NO_SSL ? false : { rejectUnauthorized: false } });
const q = async (sql, args = []) => (await pool.query(sql, args)).rows;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Même connexion que le panneau : on vérifie son cookie
function session(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)session=((\d{13})\.[a-f0-9]{48})\.([a-f0-9]{64})/);
  if (SECRET.length < 32 || !m || +m[2] <= Date.now() || !same(m[3], sign(m[1]))) return null;
  return `${m[1]}.${m[3]}`;
}

module.exports = async (req, res) => {
  const token = session(req);
  if (!token) { res.writeHead(303, { Location: '/panel' }); return res.end(); }
  const csrf = sign(`csrf:${token}`);
  const metas = (await q('SELECT guild, data FROM meta')).map(r => ({ id: r.guild, ...JSON.parse(r.data) }));

  if (req.method === 'POST') {
    const f = req.body || {};
    const guild = metas.find(m => m.id === f.guild);
    if (!same(String(f._csrf || ''), csrf) || !guild) { res.statusCode = 403; return res.end('Refusé'); }
    const price = /^[1-9]\d{0,6}$/.test(f.price) ? +f.price : 0;
    const name = String(f.name || '').trim().slice(0, 80);
    if (f.action === 'item' && name && price) {
      await q('INSERT INTO items(guild,name,price,description) VALUES($1,$2,$3,$4)',
        [guild.id, name, price, String(f.description || '').slice(0, 150)]);
    } else if (f.action === 'giveall' && price && price <= 100000) {
      await q('INSERT INTO actions(guild,type,content) VALUES($1,$2,$3)', [guild.id, 'giveall', String(price)]);
    } else if (f.action === 'role' && price && Object.hasOwn(guild.roles, f.role)) {
      await q('INSERT INTO shop(guild,role,price) VALUES($1,$2,$3) ON CONFLICT(guild,role) DO UPDATE SET price=excluded.price',
        [guild.id, f.role, price]);
    } else if (/^item:\d{1,15}$/.test(f.action)) {
      await q('DELETE FROM items WHERE guild=$1 AND id=$2', [guild.id, f.action.slice(5)]);
    } else if (/^role:\d{1,20}$/.test(f.action)) {
      await q('DELETE FROM shop WHERE guild=$1 AND role=$2', [guild.id, f.action.slice(5)]);
    }
    res.writeHead(303, { Location: '/api/boutique' });
    return res.end();
  }

  let html = '';
  for (const g of metas) {
    const roles = await q('SELECT role, price FROM shop WHERE guild=$1 ORDER BY price', [g.id]);
    const items = await q('SELECT id, name, price, description FROM items WHERE guild=$1 ORDER BY price', [g.id]);
    const hidden = `<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="guild" value="${esc(g.id)}">`;
    const rows = [
      ...items.map(i => [i.name, i.price, i.description, `item:${i.id}`]),
      ...roles.map(r => [g.roles[r.role] || r.role, r.price, 'Rôle', `role:${r.role}`])
    ].map(([n, p, d, a]) => `<tr><td>${esc(n)}</td><td>${esc(p)}</td><td>${esc(d)}</td>
      <td><form method="post">${hidden}<button name="action" value="${esc(a)}">Retirer</button></form></td></tr>`).join('');
    const options = Object.entries(g.roles).map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
    html += `<h1>Boutique de ${esc(g.name)}</h1>
<section class="card"><table><tr><th>Article</th><th>Prix</th><th>Description</th><th></th></tr>${rows}</table></section>
<div class="grid">
<form method="post" class="card">${hidden}<h2>Ajouter un objet</h2>
<label>Nom<input name="name" maxlength="80" required></label><label>Prix<input type="number" name="price" min="1" max="1000000" required></label>
<label>Description<input name="description" maxlength="150"></label><button name="action" value="item">Ajouter</button></form>
<form method="post" class="card">${hidden}<h2>Ajouter un rôle</h2>
<label>Rôle<select name="role">${options}</select></label><label>Prix<input type="number" name="price" min="1" max="1000000" required></label>
<button name="action" value="role">Ajouter</button></form>
<form method="post" class="card">${hidden}<h2>🎁 Donner à tous</h2>
<label>Pièces par membre (100 000 max)<input type="number" name="price" min="1" max="100000" required></label>
<p class="muted">Appliqué par le bot sous 10 secondes, bots exclus. Un clic = une distribution.</p>
<button name="action" value="giveall">Distribuer</button></form></div>`;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Boutique</title><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/panel.css"><link rel="stylesheet" href="/bot.css">
<body class="dashboard-body"><main class="dashboard-main"><div class="shell"><p><a href="/panel">← Retour au panneau</a></p>${html}</div></main></body></html>`);
};
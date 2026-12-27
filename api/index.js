const crypto = require('crypto');
const { Pool } = require('pg');

// ==========================================
// CONFIGURATION
// ==========================================

const WEB_PASSWORD = process.env.WEB_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const BOT_NAME = process.env.BOT_NAME || 'Mon Bot';

const SESSION_DURATION = 60 * 60 * 1000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 1,
  ssl: process.env.DB_NO_SSL
    ? false
    : { rejectUnauthorized: false }
});

const q = async (sql, args = []) => {
  const result = await pool.query(sql, args);
  return result.rows;
};

// ==========================================
// CONFIGURATION DES MODULES
// ==========================================

const CHANNELS = {
  welcome_channel: 'Salon de bienvenue',
  leave_channel: 'Salon des départs',
  level_channel: 'Annonces de niveau',
  log_channel: 'Logs',
  suggestion_channel: 'Suggestions'
};

const ROLES = {
  auto_role: 'Rôle à l’arrivée',
  staff_role: 'Rôle staff (tickets)'
};

const NAV = {
  '': '📊 Vue d’ensemble',
  config: '⚙️ Salons et rôles',
  welcome: '👋 Bienvenue',
  levels: '🏆 Niveaux',
  shop: '🛒 Boutique',
  warns: '🛡️ Modération',
  members: '👥 Membres',
  advanced: '🎚️ Réglages avancés',
  tools: '🧰 Outils',
  diag: '🩺 Diagnostic'
};

const NUMBERS = {
  xp_min: ['XP minimum par message', 15],
  xp_max: ['XP maximum par message', 25],
  xp_cooldown: ['Délai entre deux gains (secondes)', 60],
  xp_voice: ['XP par minute en vocal', 10],
  daily_amount: ['Pièces du /daily', 250],
  work_amount: ['Pièces du /travail', 80]
};

const TOGGLES = {
  off_welcome: 'Bienvenue',
  off_levels: 'Niveaux et XP',
  off_economy: 'Économie'
};

const REWARD_TABLES = {
  levels: ['rewards', 'level', 'Niveau'],
  shop: ['shop', 'price', 'Prix']
};

const UPSERT = `
  INSERT INTO settings(guild, key, value)
  VALUES($1, $2, $3)
  ON CONFLICT(guild, key)
  DO UPDATE SET value = excluded.value
`;

// ==========================================
// OUTILS DE SÉCURITÉ
// ==========================================

const esc = value =>
  String(value ?? '').replace(
    /[&<>"']/g,
    character => `&#${character.charCodeAt(0)};`
  );

const own = (object, key) =>
  Object.prototype.hasOwnProperty.call(object || {}, key);

function safeEqual(a, b) {
  const left = crypto
    .createHash('sha256')
    .update(String(a))
    .digest();

  const right = crypto
    .createHash('sha256')
    .update(String(b))
    .digest();

  return crypto.timingSafeEqual(left, right);
}

function sign(value) {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(String(value))
    .digest('hex');
}

function createSession() {
  const expires = String(Date.now() + SESSION_DURATION);
  const nonce = crypto.randomBytes(24).toString('hex');

  const payload = `${expires}.${nonce}`;

  return `${payload}.${sign(payload)}`;
}

function readSession(req) {
  const cookies = req.headers.cookie || '';

  const match = cookies.match(
    /(?:^|;\s*)session=([^;]+)/
  );

  if (!match) return null;

  const parts = match[1].split('.');

  if (parts.length !== 3) return null;

  const [expires, nonce, signature] = parts;

  if (!/^\d{13}$/.test(expires)) return null;
  if (!/^[a-f0-9]{48}$/.test(nonce)) return null;
  if (!/^[a-f0-9]{64}$/.test(signature)) return null;

  const expiry = Number(expires);

  if (!Number.isSafeInteger(expiry)) return null;
  if (expiry <= Date.now()) return null;

  const payload = `${expires}.${nonce}`;

  if (!safeEqual(signature, sign(payload))) {
    return null;
  }

  return {
    token: match[1],
    expires: expiry
  };
}

function csrfToken(session) {
  return sign(`csrf:${session.token}`);
}

function verifyCsrf(session, form) {
  if (!session) return false;

  const received = String(form._csrf || '');

  if (!/^[a-f0-9]{64}$/.test(received)) {
    return false;
  }

  return safeEqual(
    received,
    csrfToken(session)
  );
}

function sessionCookie(token) {
  return [
    `session=${token}`,
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=3600'
  ].join('; ');
}

function clearSessionCookie() {
  return [
    'session=',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0'
  ].join('; ');
}

function securityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' https://cdn.discordapp.com data:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
}

function validOrigin(req) {
  const origin = req.headers.origin;

  if (!origin) return false;

  try {
    const parsed = new URL(origin);

    return (
      parsed.protocol === 'https:' &&
      parsed.host === req.headers.host
    );
  } catch {
    return false;
  }
}

function validId(value) {
  return /^\d{1,20}$/.test(String(value || ''));
}

function validInteger(value, min, max) {
  if (!/^\d+$/.test(String(value ?? ''))) {
    return false;
  }

  const number = Number(value);

  return (
    Number.isSafeInteger(number) &&
    number >= min &&
    number <= max
  );
}

function parseForm(body) {
  if (!body || typeof body !== 'object') {
    return {};
  }

  const result = {};

  for (const [key, value] of Object.entries(body)) {
    if (typeof value === 'string') {
      result[key] = value;
    }
  }

  return result;
}

// ==========================================
// HTML
// ==========================================

function brand() {
  return `
    <a class="brand" href="/">
      <span class="brand-mark">◆</span>
      ${esc(BOT_NAME.toUpperCase())}
    </a>
  `;
}

function redirect(res, location) {
  res.writeHead(303, {
    Location: location
  });

  res.end();
}

function csrfField(session) {
  if (!session) return '';

  return `
    <input
      type="hidden"
      name="_csrf"
      value="${csrfToken(session)}"
    >
  `;
}

function page(
  res,
  body,
  bodyClass = '',
  panel = true,
  session = null
) {
  res.setHeader(
    'Content-Type',
    'text/html; charset=utf-8'
  );

  securityHeaders(res);

  let content = body;

  // Ajouter un jeton CSRF à tous les formulaires POST
  // du dashboard, y compris ceux des tableaux.
  if (session) {
    content = content.replace(
      /<form\b([^>]*)>/gi,
      (match, attributes) => {
        if (!/\bmethod\s*=\s*(?:"post"|'post'|post)(?=\s|$)/i.test(attributes)) {
          return match;
        }

        return match + csrfField(session);
      }
    );
  }

  const navigation = panel
    ? `
      <header class="dashboard-header">
        <div class="shell navigation">
          ${brand()}

          <nav>
            <a href="/">Accueil</a>
            <a href="/panel">Mes serveurs</a>
          </nav>

          ${session ? `
            <form method="post" action="/logout">
              ${csrfField(session)}

              <button
                class="nav-action"
                type="submit"
              >
                Déconnexion
              </button>
            </form>
          ` : ''}
        </div>
      </header>

      <main class="dashboard-main">
        <div class="shell">
          ${content}
        </div>
      </main>
    `
    : content;

  res.end(`
    <!doctype html>
    <html lang="fr">
    <head>
      <meta charset="utf-8">

      <meta
        name="viewport"
        content="width=device-width,initial-scale=1"
      >

      <meta name="theme-color" content="#07111f">

      <title>${esc(BOT_NAME)}</title>

      <link rel="stylesheet" href="/styles.css">
      <link rel="stylesheet" href="/panel.css">
      <link rel="stylesheet" href="/bot.css">
    </head>

    <body class="${panel ? 'dashboard-body' : esc(bodyClass)}">
      ${navigation}
    </body>
    </html>
  `);
}

function select(name, items, current) {
  const options = Object.entries(items || {})
    .map(([id, label]) => `
      <option
        value="${esc(id)}"
        ${String(id) === String(current) ? 'selected' : ''}
      >
        ${esc(label)}
      </option>
    `)
    .join('');

  return `
    <select name="${esc(name)}">
      <option value="">(aucun)</option>
      ${options}
    </select>
  `;
}

function table(heads, rows) {
  if (!rows.length) {
    return '<p class="muted">Rien pour le moment.</p>';
  }

  return `
    <table>
      <thead>
        <tr>
          ${heads.map(h => `<th>${esc(h)}</th>`).join('')}
        </tr>
      </thead>

      <tbody>
        ${rows.map(row => `
          <tr>
            ${row.map(cell => `<td>${cell}</td>`).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function icon(meta) {
  const image = String(meta.icon || '');

  if (/^https:\/\/cdn\.discordapp\.com\//.test(image)) {
    return `
      <img
        class="icon"
        src="${esc(image)}"
        alt=""
      >
    `;
  }

  return `
    <span class="icon">
      ${esc([...String(meta.name || '?')][0])}
    </span>
  `;
}

function level(xp) {
  let current = Math.max(0, Number(xp) || 0);
  let result = 0;

  while (
    result < 10000 &&
    current >= 5 * result * result + 50 * result + 100
  ) {
    current -= 5 * result * result + 50 * result + 100;
    result++;
  }

  return result;
}

// ==========================================
// PAGE D'ACCUEIL
// ==========================================

function landing(res) {
  const bot = esc(BOT_NAME);

  const cards = [
    [
      '👋',
      'Bienvenue illustrée',
      'Chaque arrivée est saluée comme il faut.',
      ['Carte avec avatar', 'Rôle automatique']
    ],
    [
      '🏆',
      'Niveaux et rôles',
      'L’activité de la communauté est récompensée.',
      ['XP à l’écrit et en vocal', 'Classement']
    ],
    [
      '🛒',
      'Économie',
      'Des pièces à gagner et à dépenser.',
      ['Gains quotidiens', 'Boutique de rôles']
    ],
    [
      '🛡',
      'Modération et tickets',
      'Le nécessaire pour ton équipe.',
      ['Sanctions et journaux', 'Support privé']
    ]
  ];

  page(res, `
    <header class="site-header">
      <div class="shell navigation">
        ${brand()}

        <nav>
          <a href="#fonctionnalites">Fonctions</a>
          <a href="#demarrage">Démarrage</a>
          <a href="#commandes">Commandes</a>
        </nav>

        <a class="nav-action" href="/panel">
          Espace admin
        </a>
      </div>
    </header>

    <section class="hero">
      <div class="shell hero-grid">
        <div>
          <p class="eyebrow">
            <span></span>
            Bot communautaire Discord
          </p>

          <h1>Fais vivre ta communauté, chaque jour.</h1>

          <p class="lead">
            ${bot} réunit accueil, niveaux, économie
            et modération au même endroit.
          </p>

          <div class="hero-actions">
            <a class="button-primary" href="/panel">
              Ouvrir l’espace admin →
            </a>

            <a class="button-ghost" href="#fonctionnalites">
              Découvrir les fonctions
            </a>
          </div>
        </div>

        <div class="status-card">
          <div class="status-topline">
            <span class="live-dot"></span>
            APERÇU DES MODULES
          </div>

          <div class="shield-mark">◇</div>

          <h2>${bot} s’en charge.</h2>

          <p>Les outils essentiels d’un serveur vivant.</p>

          <div class="status-list">
            ${['Bienvenue', 'Niveaux', 'Modération'].map(x => `
              <div>
                <span class="check">✓</span>
                <span>${x}</span>
                <strong>INCLUS</strong>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="trust-strip">
      <div class="shell trust-items">
        <p><span>01</span> Accueil illustré</p>
        <p><span>02</span> Niveaux et économie</p>
        <p><span>03</span> Réglages en ligne</p>
      </div>
    </section>

    <section class="section shell" id="fonctionnalites">
      <div class="section-heading">
        <p class="eyebrow dark">
          <span></span>
          Pensé pour Discord
        </p>

        <h2>Tout ce qu’il faut, réuni.</h2>
      </div>

      <div class="features-grid">
        ${cards.map((card, index) => `
          <article class="feature-card${index ? '' : ' featured'}">
            <p class="card-number">0${index + 1}</p>
            <div class="feature-icon">${card[0]}</div>
            <h3>${card[1]}</h3>
            <p>${card[2]}</p>

            <ul>
              ${card[3].map(item => `<li>${item}</li>`).join('')}
            </ul>
          </article>
        `).join('')}
      </div>
    </section>

    <section class="workflow-section" id="demarrage">
      <div class="shell workflow-grid">
        <div>
          <p class="eyebrow">
            <span></span>
            Mise en route
          </p>

          <h2>Prêt en quelques étapes.</h2>
        </div>

        <ol class="steps">
          ${[
            ['Place le rôle du bot', 'Au-dessus des rôles qu’il doit attribuer.'],
            ['Ouvre l’espace admin', 'Choisis les salons et les rôles.'],
            ['Teste la bienvenue', 'Depuis la page Outils.']
          ].map((item, index) => `
            <li>
              <span>0${index + 1}</span>

              <div>
                <h3>${item[0]}</h3>
                <p>${item[1]}</p>
              </div>
            </li>
          `).join('')}
        </ol>
      </div>
    </section>

    <section class="section shell command-section" id="commandes">
      <div class="section-heading compact">
        <p class="eyebrow dark">
          <span></span>
          Commandes essentielles
        </p>

        <h2>Simple à utiliser.</h2>
      </div>

      <div class="commands">
        ${[
          ['/aide', 'Toutes les commandes'],
          ['/rang', 'Ta carte de niveau'],
          ['/daily', 'Ta récompense du jour'],
          ['/avatar', 'Voir un avatar']
        ].map(command => `
          <div>
            <code>${command[0]}</code>
            <span>${command[1]}</span>
          </div>
        `).join('')}
      </div>
    </section>

    <footer>
      <div class="shell footer-content">
        ${brand()}
        <p>Bot communautaire Discord.</p>
        <a href="/panel">Espace admin</a>
      </div>
    </footer>
  `, '', false);
}

// ==========================================
// CONNEXION
// ==========================================

async function handleLogin(req, res, form) {
  const ip = String(
    req.headers['x-real-ip'] || 'inconnu'
  ).slice(0, 100);

  const attempts = await q(`
    SELECT count(*)::int AS n
    FROM attempts
    WHERE ip=$1
      AND at > now() - interval '10 minutes'
  `, [ip]);

  if (attempts[0].n >= 5) {
    res.statusCode = 429;

    return page(
      res,
      '<div class="card">Trop de tentatives. Réessaie dans 10 minutes.</div>'
    );
  }

  if (!safeEqual(String(form.password || ''), WEB_PASSWORD)) {
    await q(
      'INSERT INTO attempts(ip) VALUES($1)',
      [ip]
    );

    return redirect(res, '/panel');
  }

  const token = createSession();

  res.setHeader(
    'Set-Cookie',
    sessionCookie(token)
  );

  return redirect(res, '/panel');
}

// ==========================================
// ROUTE PRINCIPALE
// ==========================================

module.exports = async (req, res) => {
  try {
    return await handleRequest(req, res);
  } catch (error) {
    console.error('Erreur du dashboard :', error);

    if (!res.headersSent) {
      res.statusCode = 500;

      return page(
        res,
        `
          <section class="card">
            <h2>Erreur du serveur</h2>
            <p>
              Une erreur est survenue.
              Consulte les journaux Vercel.
            </p>
          </section>
        `
      );
    }

    res.end();
  }
};

async function handleRequest(req, res) {
  securityHeaders(res);

  if (
    WEB_PASSWORD.length < 12 ||
    SESSION_SECRET.length < 32
  ) {
    res.statusCode = 503;

    return page(
      res,
      `
        <div class="card login">
          Configuration de sécurité incomplète.
          Vérifie WEB_PASSWORD et SESSION_SECRET.
        </div>
      `
    );
  }

  const url = new URL(
    req.url,
    `https://${req.headers.host || 'localhost'}`
  );

  const path = url.pathname;
  const post = req.method === 'POST';
  const form = parseForm(req.body);

  if (path === '/' && !post) {
    return landing(res);
  }

  if (post && !validOrigin(req)) {
    res.statusCode = 403;
    return res.end('Origine non autorisée.');
  }

  const session = readSession(req);

  // ======================================
  // AUTHENTIFICATION
  // ======================================

  if (post && path === '/login') {
    return handleLogin(req, res, form);
  }

  if (post && path === '/logout') {
    if (!verifyCsrf(session, form)) {
      res.statusCode = 403;
      return res.end('Jeton de sécurité invalide.');
    }

    res.setHeader(
      'Set-Cookie',
      clearSessionCookie()
    );

    return redirect(res, '/panel');
  }

  if (!session) {
    return page(res, `
      <section class="dashboard-intro">
        <p class="eyebrow">
          <span></span>
          Espace d’administration
        </p>

        <h1>
          Le contrôle de ton serveur,
          au même endroit.
        </h1>
      </section>

      <form
        class="dashboard-login"
        method="post"
        action="/login"
      >
        <div class="login-symbol">◇</div>

        <h2>Connexion sécurisée</h2>

        <label>
          Mot de passe

          <input
            type="password"
            name="password"
            autocomplete="current-password"
            required
          >
        </label>

        <button type="submit">
          Se connecter →
        </button>
      </form>
    `);
  }

  // ======================================
  // PROTECTION CSRF
  // ======================================

  if (post && !verifyCsrf(session, form)) {
    res.statusCode = 403;

    return page(
      res,
      `
        <section class="card">
          <h2>Action refusée</h2>
          <p>
            Jeton de sécurité invalide.
            Recharge la page et réessaie.
          </p>
        </section>
      `,
      '',
      true,
      session
    );
  }

  // ======================================
  // SÉLECTION DU SERVEUR
  // ======================================

  const match = path.match(
    /^\/g\/(\d+)(?:\/(\w+))?$/
  );

  if (!match) {
    const guilds = await q(
      'SELECT guild, data FROM meta',
      []
    );

    const cards = guilds.map(guild => {
      let meta;

      try {
        meta = JSON.parse(guild.data);
      } catch {
        return '';
      }

      return `
        <a class="card" href="/g/${esc(guild.guild)}">
          <h2>
            ${icon(meta)}
            ${esc(meta.name)}
          </h2>

          <span class="muted">Gérer →</span>
        </a>
      `;
    }).join('');

    return page(res, `
      <main>
        <h1>Tes serveurs</h1>

        <div class="grid">
          ${
            cards ||
            '<p class="muted">Démarre le bot pour voir tes serveurs.</p>'
          }
        </div>
      </main>
    `, '', true, session);
  }

  const id = match[1];
  const tab = match[2] || '';

  if (!own(NAV, tab)) {
    return redirect(res, '/panel');
  }

  const rows = await q(
    'SELECT data FROM meta WHERE guild=$1',
    [id]
  );

  if (!rows.length) {
    return redirect(res, '/panel');
  }

  const meta = JSON.parse(rows[0].data);

  const has = (list, value) =>
    own(list, String(value));

  const name = (list, key) =>
    esc((list || {})[key] || key);

  // ======================================
  // TRAITEMENT DES FORMULAIRES
  // ======================================

  if (post) {
    if (tab === 'config' || tab === 'welcome') {
      for (const [keys, list] of [
        [CHANNELS, meta.channels],
        [ROLES, meta.roles]
      ]) {
        for (const key of Object.keys(keys)) {
          if (!(key in form)) continue;

          if (!form[key]) {
            await q(
              'DELETE FROM settings WHERE guild=$1 AND key=$2',
              [id, key]
            );
          } else if (has(list, form[key])) {
            await q(
              UPSERT,
              [id, key, String(form[key])]
            );
          }
        }
      }

      if ('welcome_message' in form) {
        await q(
          UPSERT,
          [
            id,
            'welcome_message',
            String(form.welcome_message).slice(0, 1500)
          ]
        );
      }

    } else if (
      own(REWARD_TABLES, tab) &&
      has(meta.roles, form.role) &&
      validInteger(form.value, 0, 1000000)
    ) {
      const [tableName, column] = REWARD_TABLES[tab];

      await q(
        `DELETE FROM ${tableName} WHERE guild=$1 AND role=$2`,
        [id, form.role]
      );

      if (Number(form.value) > 0) {
        await q(
          `INSERT INTO ${tableName}(guild,role,${column})
           VALUES($1,$2,$3)`,
          [id, form.role, Number(form.value)]
        );
      }

    } else if (
      tab === 'warns' &&
      validId(form.warn)
    ) {
      await q(
        'DELETE FROM warns WHERE guild=$1 AND id=$2',
        [id, form.warn]
      );

    } else if (tab === 'advanced') {
      const values = {};

      for (const key of Object.keys(NUMBERS)) {
        if (!(key in form)) continue;

        if (form[key] === '') {
          values[key] = null;
        } else if (validInteger(form[key], 0, 999999)) {
          values[key] = Number(form[key]);
        } else {
          return redirect(res, `/g/${id}/${tab}`);
        }
      }

      const stored = await q(
        'SELECT key, value FROM settings WHERE guild=$1',
        [id]
      );

      const existing = Object.fromEntries(
        stored.map(row => [row.key, row.value])
      );

      const minimum = values.xp_min ??
        (validInteger(existing.xp_min, 0, 999999)
          ? Number(existing.xp_min)
          : 15);

      const maximum = values.xp_max ??
        (validInteger(existing.xp_max, 0, 999999)
          ? Number(existing.xp_max)
          : 25);

      if (minimum > maximum) {
        res.statusCode = 400;

        return page(
          res,
          `
            <section class="card">
              <h2>Configuration invalide</h2>
              <p>
                L’XP minimale ne peut pas
                dépasser l’XP maximale.
              </p>
            </section>
          `,
          '',
          true,
          session
        );
      }

      for (const [key, value] of Object.entries(values)) {
        if (value === null) {
          await q(
            'DELETE FROM settings WHERE guild=$1 AND key=$2',
            [id, key]
          );
        } else {
          await q(
            UPSERT,
            [id, key, String(value)]
          );
        }
      }

      for (const key of Object.keys(TOGGLES)) {
        if (!(key in form)) {
          await q(UPSERT, [id, key, '1']);
        } else {
          await q(
            'DELETE FROM settings WHERE guild=$1 AND key=$2',
            [id, key]
          );
        }
      }

    } else if (
      tab === 'members' &&
      has(meta.users, form.user) &&
      validInteger(form.value, 0, 999999999) &&
      ['xp', 'money'].includes(form.kind)
    ) {
      const column = form.kind === 'xp'
        ? 'xp'
        : 'balance';

      await q(
        `INSERT INTO ${form.kind}(guild,"user",${column})
         VALUES($1,$2,$3)
         ON CONFLICT(guild,"user")
         DO UPDATE SET ${column}=excluded.${column}`,
        [id, form.user, Number(form.value)]
      );

    } else if (
      tab === 'tools' &&
      ['welcome', 'announce', 'tickets'].includes(form.type) &&
      (
        form.type === 'welcome' ||
        has(meta.channels, form.channel)
      )
    ) {
      await q(
        `INSERT INTO actions(guild,type,channel,content)
         VALUES($1,$2,$3,$4)`,
        [
          id,
          form.type,
          form.type === 'welcome' ? null : form.channel,
          String(form.content || '').slice(0, 1900)
        ]
      );

    } else {
      return redirect(res, `/g/${id}/${tab}`);
    }

    return redirect(
      res,
      `/g/${id}/${tab}?ok`
    );
  }

  // ======================================
  // PARAMÈTRES ACTUELS
  // ======================================

  const settings = await q(
    'SELECT key, value FROM settings WHERE guild=$1',
    [id]
  );

  const current = Object.fromEntries(
    settings.map(setting => [
      setting.key,
      setting.value
    ])
  );

  const fields = (keys, list) =>
    Object.entries(keys)
      .map(([key, label]) => `
        <label>
          ${esc(label)}
          ${select(key, list, current[key])}
        </label>
      `)
      .join('');

  let html = '';

  // ======================================
  // VUE D'ENSEMBLE
  // ======================================

  if (tab === '') {
    const statsRows = await q(`
      SELECT
        (SELECT count(*) FROM xp WHERE guild=$1) players,
        (SELECT coalesce(sum(messages),0)
         FROM xp WHERE guild=$1) messages,
        (SELECT coalesce(sum(balance),0)
         FROM money WHERE guild=$1) coins,
        (SELECT count(*)
         FROM warns WHERE guild=$1) warns
    `, [id]);

    const stats = statsRows[0];

    const values = [
      ['Membres', meta.count ?? '?'],
      ['Membres avec XP', stats.players],
      ['Messages récompensés', stats.messages],
      ['Pièces en circulation', stats.coins],
      ['Avertissements', stats.warns]
    ];

    const count = async tableName => {
      const result = await q(
        `SELECT count(*) AS n
         FROM ${tableName}
         WHERE guild=$1`,
        [id]
      );

      return Number(result[0].n);
    };

    const modules = [
      [
        'welcome',
        '👋 Bienvenue',
        'Carte illustrée à chaque arrivée.',
        current.welcome_channel
      ],
      [
        'levels',
        '🏆 Niveaux',
        'XP et rôles de récompense.',
        await count('rewards')
      ],
      [
        'shop',
        '🛒 Boutique',
        'Des rôles à acheter avec des pièces.',
        await count('shop')
      ],
      [
        'config',
        '🛡️ Logs',
        'Suivi des sanctions.',
        current.log_channel
      ]
    ];

    html = `
      <div class="hero">
        <h2>Bienvenue sur ton tableau de bord</h2>
        Gère ${esc(meta.name)} en quelques clics.
      </div>

      <div class="grid">
        ${values.map(([label, value]) => `
          <div class="card stat">
            <span>${esc(label)}</span>
            <strong>${esc(value)}</strong>
          </div>
        `).join('')}
      </div>

      <h2>Modules</h2>

      <div class="grid">
        ${modules.map(([key, title, description, enabled]) => `
          <a class="card module" href="/g/${id}/${key}">
            <h2>${title}</h2>
            <p>${description}</p>

            <span class="badge${enabled ? ' on' : ''}">
              ${enabled ? '● Configuré' : 'À configurer'}
            </span>
          </a>
        `).join('')}
      </div>
    `;

  // ======================================
  // SALONS ET RÔLES
  // ======================================

  } else if (tab === 'config') {
    html = `
      <form method="post">
        <div class="grid">
          <section class="card">
            <h2>Salons</h2>
            ${fields(CHANNELS, meta.channels)}
          </section>

          <section class="card">
            <h2>Rôles</h2>
            ${fields(ROLES, meta.roles)}
          </section>
        </div>

        <button type="submit">Enregistrer</button>
      </form>
    `;

  // ======================================
  // BIENVENUE
  // ======================================

  } else if (tab === 'welcome') {
    const template =
      current.welcome_message ||
      '🎉 Bienvenue {membre} sur {serveur} ! Tu es notre membre n°{nombre}.';

    const preview = template
      .split('{membre}').join('@NouveauMembre')
      .split('{serveur}').join(meta.name)
      .split('{nombre}').join(meta.count ?? '?');

    html = `
      <form method="post" class="card">
        <label>
          Message de bienvenue

          <textarea
            name="welcome_message"
            maxlength="1500"
            placeholder="🎉 Bienvenue {membre} sur {serveur} !"
          >${esc(current.welcome_message || '')}</textarea>
        </label>

        <p class="muted">
          Variables : {membre} {serveur} {nombre}
        </p>

        <button type="submit">Enregistrer</button>
      </form>

      <section class="card">
        <h2>Aperçu du message enregistré</h2>

        <div class="preview">
          <span class="icon">🤖</span>
          <div>${esc(preview)}</div>
        </div>
      </section>
    `;

  // ======================================
  // NIVEAUX ET BOUTIQUE
  // ======================================

  } else if (own(REWARD_TABLES, tab)) {
    const [tableName, column, label] = REWARD_TABLES[tab];

    const rewards = await q(
      `SELECT role, ${column} AS v
       FROM ${tableName}
       WHERE guild=$1
       ORDER BY ${column}`,
      [id]
    );

    html = `
      <section class="card">
        <h2>
          ${tab === 'shop'
            ? 'Rôles en vente'
            : 'Rôles débloqués'}
        </h2>

        ${table(
          ['Rôle', label],
          rewards.map(row => [
            name(meta.roles, row.role),
            esc(row.v)
          ])
        )}
      </section>

      <form method="post" class="card">
        <h2>Ajouter ou modifier</h2>

        <label>
          Rôle
          ${select('role', meta.roles)}
        </label>

        <label>
          ${label} (0 pour retirer)

          <input
            type="number"
            name="value"
            min="0"
            max="1000000"
            required
          >
        </label>

        <button type="submit">Valider</button>
      </form>
    `;

    if (tab === 'levels') {
      const top = await q(
        `SELECT "user", xp
         FROM xp
         WHERE guild=$1
         ORDER BY xp DESC
         LIMIT 10`,
        [id]
      );

      html += `
        <section class="card">
          <h2>Top 10</h2>

          ${table(
            ['#', 'Membre', 'Niveau', 'XP'],
            top.map((row, index) => [
              index + 1,
              name(meta.users, row.user),
              level(Number(row.xp)),
              esc(row.xp)
            ])
          )}
        </section>
      `;
    }

  // ======================================
  // RÉGLAGES AVANCÉS
  // ======================================

  } else if (tab === 'advanced') {
    html = `
      <form method="post">
        <div class="grid">
          <section class="card">
            <h2>Modules</h2>

            ${Object.entries(TOGGLES).map(([key, label]) => `
              <label class="toggle-row">
                <span>
                  <strong>${esc(label)}</strong>
                </span>

                <input
                  type="checkbox"
                  name="${esc(key)}"
                  ${current[key] ? '' : 'checked'}
                >

                <i></i>
              </label>
            `).join('')}
          </section>

          <section class="card">
            <h2>Valeurs</h2>

            <p class="muted">
              Vide = valeur par défaut.
            </p>

            ${Object.entries(NUMBERS).map(([key, [label, defaultValue]]) => `
              <label>
                ${esc(label)}

                <input
                  type="number"
                  min="0"
                  max="999999"
                  name="${esc(key)}"
                  value="${esc(current[key] || '')}"
                  placeholder="${defaultValue}"
                >
              </label>
            `).join('')}
          </section>
        </div>

        <button type="submit">Enregistrer</button>
      </form>
    `;

  // ======================================
  // MEMBRES
  // ======================================

  } else if (tab === 'members') {
    html = `
      <form method="post" class="card">
        <h2>Corriger un membre</h2>

        <label>
          Membre
          ${select('user', meta.users || {})}
        </label>

        <label>
          À modifier

          <select name="kind">
            <option value="xp">XP</option>
            <option value="money">Pièces</option>
          </select>
        </label>

        <label>
          Nouvelle valeur

          <input
            type="number"
            name="value"
            min="0"
            max="999999999"
            required
          >
        </label>

        <button type="submit">Appliquer</button>
      </form>
    `;

  // ======================================
  // OUTILS
  // ======================================

  } else if (tab === 'tools') {
    const action = (type, title, extra) => `
      <form method="post" class="card">
        <h2>${title}</h2>

        ${extra}

        <button type="submit" name="type" value="${type}">
          Lancer
        </button>
      </form>
    `;

    const channel = `
      <label>
        Salon
        ${select('channel', meta.channels)}
      </label>
    `;

    html =
      action(
        'welcome',
        '👋 Tester la bienvenue',
        '<p class="muted">Simule l’arrivée du propriétaire.</p>'
      ) +
      action(
        'announce',
        '📣 Envoyer une annonce',
        channel + `
          <label>
            Message

            <textarea
              name="content"
              maxlength="1900"
              required
            ></textarea>
          </label>
        `
      ) +
      action(
        'tickets',
        '🎫 Publier le panneau de tickets',
        channel
      ) +
      `
        <p class="muted">
          Le bot exécute la demande sous 10 secondes.
          En cas d’échec, consulte le diagnostic après 30 secondes.
        </p>
      `;

  // ======================================
  // DIAGNOSTIC
  // ======================================

  } else if (tab === 'diag') {
    const age = Math.round(
      Date.now() / 1000 - (meta.seen || 0)
    );

    const online = age >= 0 && age < 90;

    html = `
      <div class="grid">
        <div class="card stat">
          <span>État du bot</span>
          <strong>
            ${online ? '🟢 En ligne' : '🔴 Hors ligne'}
          </strong>
        </div>

        <div class="card stat">
          <span>Latence</span>
          <strong>${esc(Number(meta.latency) || 0)} ms</strong>
        </div>

        <div class="card stat">
          <span>Dernier signal</span>
          <strong>
            ${meta.seen ? esc(age) + ' s' : 'jamais'}
          </strong>
        </div>
      </div>

      <section class="card">
        <h2>Problèmes détectés</h2>

        ${table(
          ['Problème'],
          (meta.problems || []).map(value => [
            esc(value)
          ])
        )}
      </section>

      <section class="card">
        <h2>Dernières erreurs depuis le démarrage</h2>

        ${table(
          ['Message'],
          (meta.errors || []).map(value => [
            esc(value)
          ])
        )}
      </section>
    `;

  // ======================================
  // MODÉRATION
  // ======================================

  } else if (tab === 'warns') {
    const warns = await q(
      `SELECT id, "user", moderator, reason
       FROM warns
       WHERE guild=$1
       ORDER BY id DESC
       LIMIT 50`,
      [id]
    );

    html = `
      <section class="card">
        <h2>Derniers avertissements</h2>

        ${table(
          ['Membre', 'Raison', 'Par', ''],
          warns.map(warn => [
            name(meta.users, warn.user),
            esc(warn.reason),
            name(meta.users, warn.moderator),
            `
              <form method="post">
                <button
                  type="submit"
                  name="warn"
                  value="${esc(warn.id)}"
                >
                  Supprimer
                </button>
              </form>
            `
          ])
        )}
      </section>
    `;
  }

  // ======================================
  // AFFICHAGE FINAL
  // ======================================

  const tabs = Object.entries(NAV)
    .map(([key, label]) => `
      <a
        class="${key === tab ? 'on' : ''}"
        href="/g/${id}${key ? '/' + key : ''}"
      >
        ${label}
      </a>
    `)
    .join('');

  const success = url.searchParams.has('ok')
    ? '<p class="ok">✓ Enregistré</p>'
    : '';

  return page(
    res,
    `
      <div class="dashboard-toolbar">
        <div>
          <p class="eyebrow">
            <span></span>
            Serveur sélectionné
          </p>

          <strong>
            ${icon(meta)}
            ${esc(meta.name)}
          </strong>
        </div>
      </div>

      <nav class="tabs">
        ${tabs}
      </nav>

      ${success}

      ${html}
    `,
    '',
    true,
    session
  );
}
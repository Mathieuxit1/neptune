// Lancer une fois depuis le dossier du site : node ajout-boutique.js
const fs = require('fs');
const file = 'api/index.js';
const source = fs.readFileSync(file, 'utf8');
if (source.includes('item_name')) { console.log('Déjà ajouté, rien à faire.'); process.exit(0); }

const post = String.raw`} else if (tab === 'shop' && 'item_name' in form) {
      const itemName = String(form.item_name).trim().slice(0, 80);
      if (itemName && validInteger(form.item_price, 1, 1000000)) {
        await q('INSERT INTO items(guild,name,price,description) VALUES($1,$2,$3,$4)',
          [id, itemName, Number(form.item_price), String(form.item_description || '').slice(0, 150)]);
      }

    } else if (tab === 'shop' && validId(form.item_del)) {
      await q('DELETE FROM items WHERE guild=$1 AND id=$2', [id, form.item_del]);

    `;

const view = [
  "if (tab === 'shop') {",
  "      const items = await q('SELECT id, name, price, description FROM items WHERE guild=$1 ORDER BY price', [id]);",
  "      html += `<section class=\"card\"><h2>Objets en vente</h2>${table(['Objet', 'Prix', 'Description', ''],",
  "        items.map(item => [esc(item.name), esc(item.price), esc(item.description || ''),",
  "          `<form method=\"post\"><button type=\"submit\" name=\"item_del\" value=\"${esc(item.id)}\">Retirer</button></form>`]))}</section>",
  "      <form method=\"post\" class=\"card\"><h2>Ajouter un objet</h2>",
  "        <label>Nom <input name=\"item_name\" maxlength=\"80\" required></label>",
  "        <label>Prix <input type=\"number\" name=\"item_price\" min=\"1\" max=\"1000000\" required></label>",
  "        <label>Description <input name=\"item_description\" maxlength=\"150\"></label>",
  "        <button type=\"submit\">Ajouter</button></form>`;",
  "    }",
  "",
  "    "
].join('\n');

const anchors = [
  [/\}\s*else if\s*\(\s*own\(REWARD_TABLES, tab\)\s*&&/, post],
  [/if\s*\(tab === 'levels'\)\s*\{/, view]
];
let result = source;
for (const [anchor, block] of anchors) {
  const found = result.match(anchor);
  if (!found) { console.error('Repère introuvable, fichier non modifié.'); process.exit(1); }
  result = result.slice(0, found.index) + block + result.slice(found.index);
}
fs.writeFileSync('api/index.sauvegarde.txt', source);
fs.writeFileSync(file, result);
console.log('Boutique ajoutée ✔');
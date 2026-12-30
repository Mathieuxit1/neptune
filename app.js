// Petits plus de confort. Le site fonctionne aussi sans JavaScript.
'use strict';

const simple = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Recherche dans une liste (commandes, rôles)
for (const input of document.querySelectorAll('[data-filter]')) {
  const box = document.getElementById(input.dataset.filter);
  if (!box) continue;
  const items = [...box.querySelectorAll('[data-item]')].map(node => [node, simple(node.textContent)]);
  const empty = box.querySelector('[data-empty]');
  input.hidden = false;

  input.addEventListener('input', () => {
    const words = simple(input.value).split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const [node, text] of items) {
      node.hidden = !words.every(word => text.includes(word));
      if (!node.hidden) shown++;
    }
    for (const group of box.querySelectorAll('[data-group]')) {
      group.hidden = !group.querySelector('[data-item]:not([hidden])');
    }
    if (empty) empty.hidden = shown > 0;
  });

  // Entrée dans la recherche ne doit pas envoyer le formulaire autour
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') event.preventDefault();
  });
}

// Aperçu du message de bienvenue pendant la frappe
const preview = document.querySelector('[data-preview]');
const message = document.querySelector('[name="welcome_message"]');
if (preview && message) {
  message.addEventListener('input', () => {
    preview.textContent = (message.value.trim() || preview.dataset.default)
      .split('{membre}').join('@NouveauMembre')
      .split('{serveur}').join(preview.dataset.server)
      .split('{nombre}').join(preview.dataset.count);
  });
}

// Prévient avant de quitter une page avec des réglages non enregistrés
let dirty = false;
for (const form of document.querySelectorAll('form[data-guard]')) {
  form.addEventListener('input', event => {
    if (!event.target.dataset.filter) dirty = true;
  });
}
addEventListener('beforeunload', event => {
  if (dirty) event.preventDefault();
});

document.addEventListener('submit', event => {
  const button = event.submitter;
  const question = button?.dataset.confirm || event.target.dataset.confirm;
  if (question && !confirm(question)) {
    event.preventDefault();
    return;
  }
  dirty = false;
  // un double clic n'envoie pas deux fois la même demande
  if (button) setTimeout(() => { button.disabled = true; });
});

// Retour en arrière : les boutons désactivés redeviennent utilisables
addEventListener('pageshow', event => {
  if (event.persisted) for (const button of document.querySelectorAll('button:disabled')) button.disabled = false;
});

// Sur mobile, amène l'onglet actif dans la partie visible du menu
const active = document.querySelector('.side nav [aria-current]');
if (active) {
  const nav = active.closest('nav');
  nav.scrollLeft = active.offsetLeft - nav.clientWidth / 2 + active.clientWidth / 2;
}

// customItems.js — Create custom dnd5e items from markdown definitions

import { resolveIcon } from "./icons.js";

const ITEM_TYPE_MAP = {
  weapon:     "weapon",
  armor:      "equipment",
  armour:     "equipment",
  equipment:  "equipment",
  consumable: "consumable",
  potion:     "consumable",
  tool:       "tool",
  loot:       "loot",
  treasure:   "loot",
  feature:    "feat",
  feat:       "feat",
  spell:      "spell",
};

const RARITY_MAP = {
  common:      "common",
  uncommon:    "uncommon",
  rare:        "rare",
  "very rare": "veryRare",
  veryrare:    "veryRare",
  legendary:   "legendary",
  artifact:    "artifact",
};

// Verified against Foundry v14 core icons
const TYPE_ICONS = {
  weapon:     "icons/weapons/swords/sword-guard-steel-green.webp",
  equipment:  "icons/equipment/chest/breastplate-banded-steel.webp",
  consumable: "icons/consumables/potions/bottle-round-corked-red.webp",
  tool:       "icons/tools/hand/hammer-and-nail.webp",
  loot:       "icons/commodities/currency/coins-assorted-mix-copper-silver-gold.webp",
  feat:       "icons/magic/symbols/rune-sigil-green.webp",
  spell:      "icons/magic/light/beam-rays-yellow.webp",
};

const FALLBACK_ICON = "icons/svg/item-bag.svg";
const _iconChecks   = new Map();

// True if the image actually loads from the Foundry server (missing files 404)
function iconExists(path) {
  if (!path) return Promise.resolve(false);
  if (_iconChecks.has(path)) return _iconChecks.get(path);
  const check = new Promise(resolve => {
    const img   = new Image();
    const timer = setTimeout(() => resolve(false), 5000);
    img.onload  = () => { clearTimeout(timer); resolve(true);  };
    img.onerror = () => { clearTimeout(timer); resolve(false); };
    img.src = /^(https?:|data:)/.test(path) ? path : foundry.utils.getRoute(path);
  });
  _iconChecks.set(path, check);
  return check;
}

// ─── Closest real icon on the server ──────────────────────────────────────────
// Markdown files often name icons that don't exist. Index the server's real core
// icons once per session (icons/<category>/<subfolder>/file) and pick the file that
// best matches the requested file name and the item name.

const COLOR_WORDS = new Set(["black","blue","brown","bronze","copper","gold","gray","green","grey",
  "iron","metal","orange","pink","purple","red","silver","steel","tan","white","wood","yellow"]);
const STOP_WORDS  = new Set(["and","the","for","with","dose","set","pack"]);

let _iconIndex = null;

function browseDir(dir) {
  const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  return FP.browse("public", dir).catch(() => null);
}

function getIconIndex() {
  if (_iconIndex) return _iconIndex;
  _iconIndex = (async () => {
    const files = [];
    const walk  = async (dir, depth) => {
      const listing = await browseDir(dir);
      if (!listing) return;
      files.push(...(listing.files ?? []));
      if (depth > 0) await Promise.all((listing.dirs ?? []).map(d => walk(d, depth - 1)));
    };
    await walk("icons", 2);
    console.log(`Markdown Importer: Indexed ${files.length} core icons`);
    return files;
  })();
  return _iconIndex;
}

function words(str) {
  let text = str;
  try { text = decodeURIComponent(str); } catch { /* keep raw */ }
  return text.toLowerCase().replace(/\.\w+$/, "").split(/[^a-z0-9]+/)
    .filter(w => w.length > 2 && !STOP_WORDS.has(w) && !/^x?\d+$/.test(w));
}

async function findSimilarIcon(requested, name) {
  if (requested && /^(https?:|data:)/.test(requested)) return null;

  // Word weights: item-name words and the requested file's first word (usually the
  // noun, e.g. "bomb" in bomb-round-grey) count most; colours count least.
  const want = new Map();
  const add  = (w, weight) => want.set(w, Math.max(want.get(w) ?? 0, COLOR_WORDS.has(w) ? 0.25 : weight));
  const reqParts = (requested ?? "").split("/");
  const reqWords = words(reqParts.pop() ?? "");
  reqWords.forEach((w, i) => add(w, i === 0 ? 2 : 1));
  words(name).forEach(w => add(w, 2));
  const wantDirs = new Set(reqParts.slice(1));     // e.g. "consumables", "explosives"

  let best = null, bestScore = 0;
  for (const file of await getIconIndex()) {
    const segs  = file.split("/");
    let score = 0, strong = false;
    for (const w of new Set(words(segs.pop()))) {
      const weight = want.get(w) ?? 0;
      score += weight;
      if (weight >= 2) strong = true;
    }
    if (!strong) continue;                        // must share the noun or an item-name word
    for (const d of segs) if (wantDirs.has(d)) score += 0.5;
    if (score > bestScore) { best = file; bestScore = score; }
  }
  return best;
}

// Markdown icon if it exists → closest real icon on the server → compendium match
// by name → type default → item bag
async function pickIcon(name, type, requested) {
  if (await iconExists(requested)) return requested;

  const similar = await findSimilarIcon(requested, name).catch(() => null);
  if (similar && await iconExists(similar)) {
    console.warn(`Markdown Importer: Icon not found for "${name}" (${requested}) — using ${similar}`);
    return similar;
  }

  if (requested) console.warn(`Markdown Importer: Icon not found for "${name}" (${requested}) — using a fallback`);
  const candidates = [await resolveIcon(name, type), TYPE_ICONS[type]];
  for (const c of candidates) {
    if (c && c !== FALLBACK_ICON && await iconExists(c)) return c;
  }
  return FALLBACK_ICON;
}

export async function buildCustomItemData(shopItem) {
  const props      = shopItem.customProps || {};
  const type       = ITEM_TYPE_MAP[props.type?.toLowerCase()] || "loot";
  const rarity     = RARITY_MAP[props.rarity?.toLowerCase()] || "common";
  const weight     = parseFloat(props.weight) || 0;
  const description = props.description || "";
  const icon       = await pickIcon(shopItem.name, type, props.icon);
  const damage     = props.damage || null;
  const damageType = props["damage type"] || props.damagetype || null;
  const range      = props.range || null;
  const acBonus    = parseInt(props.ac) || null;

  const system = {
    description: { value: `<p>${description}</p>` },
    rarity,
    price:    { value: shopItem.price ?? 0, denomination: shopItem.currency ?? "gp" },
    weight:   { value: weight },
    quantity: shopItem.quantity === -1 ? 1 : (shopItem.quantity ?? 1),
  };

  if (type === "weapon" && damage) {
    const dmgParts = damage.match(/(\d+)d(\d+)/i);
    system.damage = {
      base: {
        number:       dmgParts ? parseInt(dmgParts[1]) : 1,
        denomination: dmgParts ? parseInt(dmgParts[2]) : 4,
        types:        damageType ? [damageType.toLowerCase()] : [],
      },
    };
    if (range) {
      const rangeParts = range.match(/(\d+)(?:\/(\d+))?/);
      system.range = {
        value: rangeParts ? parseInt(rangeParts[1]) : 5,
        long:  rangeParts?.[2] ? parseInt(rangeParts[2]) : null,
        units: "ft",
      };
    }
  }

  if (type === "equipment" && acBonus) {
    system.armor = { value: acBonus };
  }

  return {
    name:   shopItem.name,
    type,
    img:    icon,
    system,
  };
}

export async function createCustomItem(shopItem) {
  const data    = await buildCustomItemData(shopItem);
  // World items default to no player access; shop items need Observer so players can open them
  data.ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
  const created = await Item.create(data);
  ui.notifications.info(`Markdown Importer: Created custom item "${created.name}"`);
  return created;
}

// Attach custom items directly to an actor
export async function attachCustomItems(actor, parsed) {
  const customItems = parsed.customItems || [];
  if (!customItems.length) return;

  const itemsToCreate = [];

  for (const shopItem of customItems) {
    try {
      const data = await buildCustomItemData(shopItem);
      itemsToCreate.push(data);
    } catch(e) {
      console.error(`Markdown Importer: Failed to build custom item "${shopItem.name}":`, e);
    }
  }

  if (itemsToCreate.length) {
    await actor.createEmbeddedDocuments("Item", itemsToCreate);
    ui.notifications.info(`Markdown Importer: Added ${itemsToCreate.length} custom item${itemsToCreate.length !== 1 ? "s" : ""} to ${actor.name}`);
  }
}

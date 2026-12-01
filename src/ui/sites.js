// Labels over the player's unfinished building sites in the 3D view: the building and how far
// its deliveries have got ("Storage 15/20 wood"). Hidden when the site is far from the camera.
// The list of sites is looked at twice a second; a label's text is written only when it changes,
// and its place only when it moves on the screen (labels.js).
// Also the words for a building's progress that the roster uses.

import { BUILDINGS, RESOURCES } from '../sim/constants.js';
import { listBuildings } from '../sim/roster.js';
import { createWorldLabel } from './labels.js';

const REFRESH_MS = 500;
const FAR = 75;          // tiles from the eye beyond which a label is hidden

/** A building kind's name with a capital: "Storage hut". */
export function buildingName(kind) {
  const n = BUILDINGS[kind] ? BUILDINGS[kind].name : 'building';
  return n[0].toUpperCase() + n.slice(1);
}

/** Short progress of a site record (listBuildings): "15/20 wood, 3/15 stone". */
export function siteShort(rec) {
  const cost = BUILDINGS[rec.kind] ? BUILDINGS[rec.kind].cost : [];
  const parts = [];
  for (let r = 0; r < RESOURCES.length; r++) if (cost[r] > 0) parts.push(`${rec.got[r]}/${cost[r]} ${RESOURCES[r].name}`);
  return parts.join(', ');
}

/** Long progress of a site record: "15 of 20 wood, 3 of 15 stone". */
export function siteLong(rec) {
  const cost = BUILDINGS[rec.kind] ? BUILDINGS[rec.kind].cost : [];
  const parts = [];
  for (let r = 0; r < RESOURCES.length; r++) if (cost[r] > 0) parts.push(`${rec.got[r]} of ${cost[r]} ${RESOURCES[r].name}`);
  return parts.join(', ');
}

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

export function createSiteLabels(root, { world, player, cam }) {
  const labels = [];          // a pool, one per site shown
  const list = [];            // listBuildings records (reused)
  const anchors = [];         // [x, y, z] per label
  let last = -1, count = 0;

  function refresh() {
    listBuildings(world, player, list);
    count = 0;
    for (const rec of list) {
      if (rec.finished) continue;
      if (!labels[count]) { labels.push(createWorldLabel(root, 'site-label')); anchors.push([0, 0, 0]); }
      const lab = labels[count];
      const word = buildingName(rec.kind).split(' ')[0];
      lab.html(`<b>${esc(word)}</b> ${esc(siteShort(rec))}`);
      const a = anchors[count];
      a[0] = rec.x + 0.5; a[1] = rec.y + 0.5; a[2] = world.top[rec.y * world.width + rec.x] + 2.1;
      count++;
    }
    for (let k = count; k < labels.length; k++) labels[k].show(false);
  }

  /** Once a frame: the list now and then, the places every frame (written only when they move). */
  function update(now, cssW, cssH) {
    if (last < 0 || now - last >= REFRESH_MS) { last = now; refresh(); }
    const e = cam.eye;
    for (let k = 0; k < count; k++) {
      const a = anchors[k], lab = labels[k];
      const near = Math.hypot(a[0] - e[0], a[1] - e[1], a[2] - e[2]) < FAR;
      lab.show(near);
      if (near) lab.place(cam, a[0], a[1], a[2], cssW, cssH);
    }
  }

  return { update, get count() { return count; } };
}

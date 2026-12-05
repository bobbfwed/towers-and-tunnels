// Draws the workers. Every worker in view is a copy of one small box figure (FIGURE in
// models.js, built into a mesh by figure-mesh.js), all drawn with one instanced draw call; a
// second call lays a soft blob shadow under each, and a third draws far-away workers as pins of
// a fixed size in the team colour, so a zoomed-out player still sees where his crowd is.
//
// Per frame the main program writes one 36-byte record per worker in view and uploads them in
// one go. The graphics card does the rest: it swings the legs and arms from the walk phase,
// raises the arms of a falling worker, bobs a drowning one with its arms waving, turns the
// figure, and blends figure into pin by its size on screen. No work per limb on the main
// thread, and nothing is allocated per frame.
//
// Record (48 bytes): x y z (the drawn soles), turn (radians, as in boxes.js), walk phase
// (radians), shadow height, shadow slope east and south (float32 each); then four bytes: team |
// seed << 3, gait (how much it walks, 0 to 255), fall pose, drown pose; then four more: dig pose,
// underground (255 when the worker has a roof over its head, for the X-ray), load (0 for none,
// else the resource + 1), tool (0 for none, else 1 + kind * 3 + tier); then (milestone 5) four
// more: its hand weapon (HAND_WEAPONS index), the fighting pose (0 to 255: 255 trading blows,
// about 150 walking at its foe), how far its blow has gone (255 at the blow, running down to 0
// before the next), the flash of being struck; and four more: dying (0 to 255), vanishing (the fog
// of war, milestone 6: 255 when gone from sight) and two spare.
//
// Fighting (milestone 5): a worker with a foe turns to face it; the left arm, which holds the
// weapon (a spear levelled at the foe, a sword raised and brought down, or a fist), strikes in
// time with its real blows (the rules' blow timer). A worker struck flashes red for a moment. A
// worker that dies tips over backward and sinks away in under a second: a small fixed pool of
// "dying" records drawn after the live ones (nothing is done when nobody dies). The crew of a
// siege weapon turn to face it.
//
// The second small mesh (PICK in models.js) holds what a worker has in its hands: its tool (an
// axe or a shovel, the head coloured by tier; held upright, swung when digging), the bare pick of
// a digger with no tool, and the box of a worker carrying a load, in the resource's colour. It is
// drawn only when someone in view digs, carries or holds a tool, and each part shrinks to
// nothing on workers that do not need it.
//
// The see-through pass (drawSeeThrough): the player's own figures are drawn once more where
// something stands in front of them (the depth test reversed), as a faint flat shape in the
// team colour, so a worker behind the keep, a tree or a hill can still be found.
//
// The underground views: in the cutaway, figures, shadows and pins on the camera's side of the
// cut are not drawn; in the X-ray, workers underground are drawn bright and on top of
// everything, and workers on the surface faint (renderer.js clears the depth for that).
//
// What is smoothed here, on the drawing side only: the simulation moves a worker in whole
// steps and sometimes jumps (a step starts a tenth of a tile in, a worker whose floor vanished
// snaps to its tile, a turn flips its direction at once). The drawn place follows the true one
// at a capped speed a little above the walking pace, so jumps become short glides; the facing
// turns over a few frames; the poses fade in and out.

import { W_NONE, W_WALK, W_FALL, W_DROWN, W_DIG, DIR_DX, DIR_DY, DROWN_TICKS, LEVELS, WATER, TOOL_NONE, RESOURCES, BLOW_TICKS, WEAPON_HANDS } from '../sim/constants.js';
import { workerPosition, workerFromHandle, FIGHT_NONE, FIGHT_STRIKE, NO_FOE, ACT_ATTACK, ACT_ATTACK_HUT, ACT_ATTACK_ENGINE } from '../sim/workers.js';
import { ENGINE_READY } from '../sim/engine-store.js';
import {
  createVariants, createBuffer, LIGHT_GLSL, LIGHT_UNIFORMS, setLightUniforms, VIEW_GLSL,
  setViewUniforms, VARIANT_PLAIN,
} from './gl.js';
import { FIGURE, PICK, figureTeamColours, RESOURCE_COLOURS } from './models.js';
import { buildFigureMesh, FIGURE_VERTEX_BYTES } from './figure-mesh.js';
import { standHeight, floorBelow } from './standing.js';
import { groundTop } from './ground.js';
import { visibleTo, SEE_WORKER } from './fog.js';
import { workerPose, POSE_CHOP, POSE_PICK, POSE_CUT, POSE_BEND, POSE_HAMMER, POSE_CRAFT, POSE_KNEEL, POSE_SHOVEL, POSE_LOAD, POSE_PULL, POSE_HANDOVER, POSE_IDLE, POSE_GUARD } from './poses.js';
import { DIRECTIVES } from '../sim/directive-table.js';
import { stepBase } from '../sim/scrolls.js';

export const RECORD_BYTES = 48;

const RECORD_FLOATS = RECORD_BYTES / 4;

const MESH = buildFigureMesh(FIGURE);
const PICK_MESH = buildFigureMesh(PICK);
export const FIGURE_TRIANGLES = MESH.triangles;
/** The figure's height (soles to the tip of the hood), in levels. */
export const FIGURE_HEIGHT = MESH.max[2];
const HEIGHT = FIGURE_HEIGHT;

// Figure to pin: a figure drawn PIN_FULL CSS pixels tall or more is all figure; one PIN_ONLY
// pixels tall or less is all pin; in between the pin grows in over the figure while the figure
// shrinks away under it, so there is no pop. CSS pixels, so a phone (whose CSS pixel is
// physically bigger) switches at about the same size to the eye as a desktop screen.
const PIN_FULL = 13, PIN_ONLY = 7;
const PIN_W = 9, PIN_H = 13;           // pin size in CSS pixels

const MAX_SPEED = 2.7;     // tiles a second the drawn place may move toward the true one
const SNAP = 1.6;          // farther than this (a new worker, a teleport): jump at once
const Z_SPEED = 5;         // levels a second the drawn height may change while walking
const TURN_RATE = 16;      // per second: how quickly the facing catches up
const GAIT_RATE = 9;       // per second: walking pose in and out
const POSE_RATE = 10;      // per second: falling and drowning poses in and out
const STRIDE = 2 * Math.PI * 1.05; // walk phase per tile walked: about one full stride a tile
const FIGHT_RATE = 9;      // per second: the fighting pose in and out
const FLASH_FADE = 3.2;    // per second: the red flash of a blow fades
const GHOSTS = 24;         // dying figures drawn at once at most (a fixed budget)
const GHOST_LIFE = 0.85;   // seconds a dying figure takes to tip over and fade
const VANISH_SECONDS = 0.4; // another player's worker dissolves away this fast at the edge of sight
const POSE_IN = 7;         // per second: a task pose eases in
const POSE_OUT = 8;        // per second: and out, before the next one starts
// Ten workers on one tile must not look like one (the owner, 0.1.01): each is drawn a little off
// the middle of its tile, by a fixed amount from its slot, more to the side than along its way
// (so a file walking out of the door goes two or three abreast), and its stride starts at its own
// point. Not in a tunnel, where there is no room to the side.
const SPREAD_SIDE = 0.36, SPREAD_ALONG = 0.22; // tiles, at most, either way
const PACE_DEFAULT = 10;   // ticks a tile, when the rules give no pace of their own
// Directive keys by id, for the poses (poses.js; a directive added later has its key too).
const KEY_OF = (d) => (DIRECTIVES[d] ? DIRECTIVES[d].key : '');

const TWO_PI = 2 * Math.PI;
// The figure faces +y in its own space; turn t sends +y to (-sin t, cos t).
const TURN_OF_DIR = Float64Array.from(DIR_DX, (dx, d) => Math.atan2(-dx, DIR_DY[d]));

const s = FIGURE.scale, J = FIGURE.joints, B = FIGURE.bands, C = FIGURE.colours;
const HAND_L = PICK.handL;
const LOAD_ANCHOR = PICK.loadAnchor;
const v3 = (a) => `vec3(${(a[0] * s).toFixed(4)}, ${(a[1] * s).toFixed(4)}, ${(a[2] * s).toFixed(4)})`;
const rgb = (c) => `vec3(${(c[0] / 255).toFixed(4)}, ${(c[1] / 255).toFixed(4)}, ${(c[2] / 255).toFixed(4)})`;
const f = (x) => x.toFixed(4);

// The instance attributes and the size test shared by the three programs.
const INSTANCE_GLSL = `
layout(location = 4) in vec4 iPlace;  // x y z turn
layout(location = 5) in vec4 iMore;   // phase, shadow height, shadow slope x, y
layout(location = 6) in vec4 iFlags;  // team and seed, gait, fall, drown
layout(location = 7) in vec4 iPose;   // dig, underground, load (resource + 1), tool (1 + kind * 3 + tier)
layout(location = 8) in vec4 iFight;  // hand weapon, fighting pose, blow, flash of being struck
layout(location = 9) in vec4 iDie;    // dying, spare
uniform mat4 uViewProj;
uniform float uPxPerUnit;             // CSS pixels per world unit at distance 1
// 1 when the figure is big enough on screen to draw, 0 when only its pin should show.
float figureShare(out vec4 clipMid) {
  clipMid = uViewProj * vec4(iPlace.xyz + vec3(0.0, 0.0, ${f(HEIGHT / 2)}), 1.0);
  float px = ${f(HEIGHT)} * uPxPerUnit / max(clipMid.w, 0.001);
  return clamp((px - ${f(PIN_ONLY)}) / ${f(PIN_FULL - PIN_ONLY)}, 0.0, 1.0);
}
`;

const FIGURE_VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColour;
layout(location = 2) in float aKind;
${INSTANCE_GLSL}
uniform float uTime;
uniform float uTool;    // 1 while drawing the picks and loads over the figures (see PICK in models.js)
uniform float uSeeThrough; // 1 for the see-through pass (drawSeeThrough)
uniform float uPlayer;  // whose figures the see-through pass shows
uniform vec3 uEye;
uniform vec3 uTunic[8];
uniform vec3 uHood[8];
uniform vec3 uLoad[${RESOURCES.length}];
uniform vec3 uTier[3];   // tool head colour by tier
out vec3 vWorld;
out vec3 vLocal;
flat out vec3 vColour;
flat out float vBand;
flat out float vDetail;
flat out float vUnder;
flat out vec3 vTeam;
flat out float vFlash;
flat out float vDie;
flat out float vVanish;
flat out float vSpark;

// Swing about the side axis through o: a positive angle moves what hangs below o forward.
vec3 swing(vec3 p, vec3 o, float a) {
  vec3 d = p - o; float c = cos(a), s = sin(a);
  return o + vec3(d.x, d.y * c - d.z * s, d.y * s + d.z * c);
}
// Turn about the upright axis through o (a guard's head looking about).
vec3 yaw(vec3 p, vec3 o, float a) {
  vec3 d = p - o; float c = cos(a), s = sin(a);
  return o + vec3(d.x * c - d.y * s, d.x * s + d.y * c, d.z);
}
// Tip about the forward axis through o: a positive angle moves what hangs below o toward +x.
vec3 tip(vec3 p, vec3 o, float a) {
  vec3 d = p - o; float c = cos(a), s = sin(a);
  return o + vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
}

void main() {
  int kind = int(aKind + 0.5);
  int part = kind & 7, role = (kind >> 3) & 3, band = kind >> 5;
  int tf = int(iFlags.x * 255.0 + 0.5);
  int team = tf & 7;
  int loadRes = clamp(int(iPose.z * 255.0 + 0.5) - 1, 0, ${RESOURCES.length - 1});
  float carry = iPose.z > 0.002 ? 1.0 : 0.0;
  // (A load part has its own colour: models.js, LOAD_SHAPES.)
  vColour = role == 1 ? uTunic[team] : role == 2 ? uHood[team] : aColour.rgb;
  vTeam = uHood[team];
  vFlash = iFight.w;
  vDie = iDie.x;
  vVanish = iDie.y;
  vSpark = 0.0;
  if (uSeeThrough > 0.5 && (float(team) != uPlayer || iPose.y > 0.5 || iDie.x > 0.0)) {
    // The see-through pass shows only the player's own workers above ground.
    vWorld = vec3(0.0); vLocal = vec3(0.0); vBand = 0.0; vDetail = 0.0; vUnder = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;
  }
  vBand = float(band);
  vLocal = aPos;
  vec4 clipMid;
  float k = figureShare(clipMid);
  vDetail = ${f(HEIGHT)} * uPxPerUnit / max(clipMid.w, 0.001);
  vUnder = iPose.y;
  if (k <= 0.0) { vWorld = vec3(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  float seed = float(tf >> 3) / 31.0;
  float gait = iFlags.y, fall = iFlags.z, drown = iFlags.w, dig = iPose.x;
  float t = uTime + seed * 9.0;

  // Walking: legs and arms swing opposite; the body dips as the legs spread, so the feet stay
  // on the ground, and leans forward a little.
  float sw = sin(iMore.x);
  float legL = 0.46 * sw * gait, legR = -legL;
  float armL = -0.42 * sw * gait, armR = -armL;
  float spread = 0.07, lean = 0.08 * gait, roll = 0.0, nod = 0.0;
  float dz = -${f(0.6 * s)} * (1.0 - cos(legL));

  // Carrying: both arms held forward round the box, swinging only a little.
  armL = mix(armL, 1.0 + 0.06 * sw * gait, carry);
  armR = mix(armR, 1.0 - 0.06 * sw * gait, carry);
  spread = mix(spread, 0.0, carry);

  // Digging: both hands together as if on a pick, raised slowly over the head and brought down
  // fast in front, about two strokes a second (quicker than a walking stride); the body bows
  // into each stroke, legs planted apart. It faces the place it digs (its walking direction).
  float stroke = fract(t * 1.9);
  float up = stroke < 0.7 ? smoothstep(0.0, 0.7, stroke) : 1.0 - smoothstep(0.7, 0.86, stroke);
  float armDig = mix(0.25, 2.85, up);
  legL = mix(legL, 0.2, dig);
  legR = mix(legR, -0.24, dig);
  armL = mix(armL, armDig, dig);
  armR = mix(armR, armDig, dig);
  spread = mix(spread, -0.04, dig);
  lean = mix(lean, 0.34 - 0.3 * up, dig);
  dz = mix(dz, -0.04, dig);

  // Falling: arms thrown up and flailing, legs kicking, leaning back.
  float fl = sin(t * 15.0), fl2 = sin(t * 13.0 + 1.7);
  legL = mix(legL, 0.55 + 0.35 * fl2, fall);
  legR = mix(legR, -0.35 - 0.35 * fl2, fall);
  armL = mix(armL, 2.75 + 0.22 * fl, fall);
  armR = mix(armR, 2.75 - 0.22 * fl, fall);
  spread = mix(spread, 0.5, fall);
  lean = mix(lean, -0.18, fall);
  roll = mix(roll, 0.14 * sin(t * 5.0), fall);
  dz = mix(dz, 0.0, fall);

  // Drowning: low in the water, bobbing, arms waving over the head in turn, head tipped back.
  float wv = sin(t * 9.0);
  legL = mix(legL, 0.35 * sin(t * 7.0), drown);
  legR = mix(legR, -0.35 * sin(t * 7.0), drown);
  armL = mix(armL, 2.55 + 0.5 * wv, drown);
  armR = mix(armR, 2.55 - 0.5 * wv, drown);
  spread = mix(spread, 0.42 + 0.12 * sin(t * 4.5), drown);
  lean = mix(lean, -0.12, drown);
  roll = mix(roll, 0.1 * sin(t * 3.1), drown);
  nod = mix(nod, 0.35, drown); // a positive swing tips what is above the neck back
  dz = mix(dz, 0.07 * sin(t * 4.5), drown);

  // Fighting: the left arm, which holds the weapon, strikes in time with the real blows (blow is
  // 1 just after one, running down to 0 before the next): a spear drawn back and thrust, a sword
  // raised over the head and brought down, a fist pulled back and punched. Feet planted apart,
  // leaning into the blow; the right arm up a little for balance.
  int wcode = int(iFight.x * 255.0 + 0.5);
  float fk = iFight.y, blow = iFight.z;
  float hitOut = smoothstep(0.5, 0.92, blow);
  float armFight = wcode == 2 ? mix(2.75, 0.7, hitOut) : wcode == 1 ? mix(0.9, 1.6, hitOut) : mix(0.5, 1.65, hitOut);
  float still = fk * (1.0 - gait);
  armL = mix(armL, armFight, fk);
  armR = mix(armR, 0.55 - 0.2 * hitOut, fk * (1.0 - carry));
  legL = mix(legL, 0.3, still);
  legR = mix(legR, -0.22, still);
  lean = mix(lean, 0.04 + 0.2 * hitOut, fk);
  roll = mix(roll, (wcode == 2 ? 0.1 : 0.05) * (hitOut - 0.5), fk);

  // The task poses (poses.js): one per record (iDie.z) with its weight (iDie.w), faded out while
  // the worker walks, digs, falls, drowns or fights. Each is a few angles from the time; the
  // tool is brought into the stroke for the working ones, and a smith's blow strikes a spark.
  int pose = int(iDie.z * 255.0 + 0.5);
  float pk = iDie.w * (1.0 - gait) * (1.0 - max(dig, max(fall, drown))) * (1.0 - fk);
  float headYaw = 0.0, poseTool = 0.0;
  if (pose > 0 && pk > 0.002) {
    float pL = 0.0, pR = 0.0, aL = 0.0, aR = 0.0, pSpread = 0.07, pLean = 0.0, pRoll = 0.0, pNod = 0.0, pDz = 0.0;
    if (pose == ${POSE_CHOP}) {
      // An axe swung from over the shoulder, across: both hands on the haft, a twist of the body.
      float s1 = fract(t * 1.5), u = s1 < 0.65 ? smoothstep(0.0, 0.65, s1) : 1.0 - smoothstep(0.65, 0.8, s1);
      aL = mix(0.55, 2.2, u); aR = mix(0.5, 2.35, u); pSpread = -0.14; pRoll = 0.14 * (u - 0.5);
      pLean = 0.2 - 0.12 * u; pL = 0.2; pR = -0.2; poseTool = 1.0;
    } else if (pose == ${POSE_PICK}) {
      float s1 = fract(t * 1.7), u = s1 < 0.7 ? smoothstep(0.0, 0.7, s1) : 1.0 - smoothstep(0.7, 0.86, s1);
      aL = mix(0.25, 2.85, u); aR = aL; pSpread = -0.04; pLean = 0.34 - 0.3 * u; pL = 0.2; pR = -0.24; pDz = -0.04;
      poseTool = 1.0;
    } else if (pose == ${POSE_CUT}) {
      // Bent low over the crop, the right hand cutting to and fro.
      aR = 0.95 + 0.4 * sin(t * 7.0); aL = 0.75; pLean = 0.72; pL = 0.38; pR = -0.12; pDz = -0.07; pSpread = 0.12;
    } else if (pose == ${POSE_BEND}) {
      // Down to the ground and up again, about once a second and a half.
      float b = 0.5 - 0.5 * cos(t * 4.2);
      aL = 0.45 + 0.75 * b; aR = aL; pLean = 0.12 + 0.68 * b; pL = 0.16 * b; pR = -0.16 * b; pDz = -0.06 * b; pSpread = 0.0;
    } else if (pose == ${POSE_HAMMER} || pose == ${POSE_CRAFT}) {
      // The right arm hammering, the left holding the work.
      float r = pose == ${POSE_CRAFT} ? 3.0 : 2.6;
      float s1 = fract(t * r), u = s1 < 0.6 ? smoothstep(0.0, 0.6, s1) : 1.0 - smoothstep(0.6, 0.72, s1);
      aR = mix(0.75, 2.55, u); aL = pose == ${POSE_CRAFT} ? 1.15 : 0.9; pLean = 0.24; pL = 0.15; pR = -0.15;
      poseTool = 1.0;
      if (pose == ${POSE_CRAFT}) vSpark = step(0.69, s1) * (1.0 - smoothstep(0.69, 0.95, s1)) * pk;
    } else if (pose == ${POSE_KNEEL}) {
      // Down on one knee, pounding the ground with both hands on the tool.
      float s1 = fract(t * 2.2), u = s1 < 0.6 ? smoothstep(0.0, 0.6, s1) : 1.0 - smoothstep(0.6, 0.75, s1);
      pL = 1.25; pR = -0.95; pDz = -0.3; aL = mix(0.55, 1.9, u); aR = aL; pLean = 0.45; pSpread = -0.06; poseTool = 1.0;
    } else if (pose == ${POSE_SHOVEL}) {
      // A spade driven in, then the earth thrown back.
      float s1 = fract(t * 1.2);
      aL = s1 < 0.5 ? mix(1.5, 0.45, s1 * 2.0) : mix(0.45, 1.9, (s1 - 0.5) * 2.0); aR = aL;
      pLean = 0.35 + 0.18 * sin(s1 * 6.2832); pL = 0.25; pR = -0.2; pSpread = -0.05; poseTool = 1.0;
    } else if (pose == ${POSE_LOAD}) {
      // Lifting the load up and forward into the weapon.
      float u = 0.5 - 0.5 * cos(t * 3.0);
      aL = mix(1.0, 2.15, u); aR = aL; pLean = mix(0.1, -0.12, u); pDz = 0.03 * u; pSpread = 0.0;
    } else if (pose == ${POSE_PULL}) {
      // The crew: both hands forward on a rope, leaning back on each pull.
      float u = 0.5 - 0.5 * cos(t * 2.4);
      aL = mix(1.35, 0.75, u); aR = aL; pLean = mix(0.12, -0.3, u); pL = 0.3; pR = -0.3; pSpread = 0.0;
    } else if (pose == ${POSE_HANDOVER}) {
      // An arm held out with the orders; a small bow.
      aR = 1.45 + 0.06 * sin(t * 3.0); aL = 0.12; pLean = 0.14; pNod = -0.12;
    } else if (pose == ${POSE_IDLE}) {
      // A small shift of weight from foot to foot.
      float w = sin(t * 1.1);
      pRoll = 0.06 * w; pL = 0.05 * w; pR = -0.05 * w; aL = 0.08 + 0.06 * sin(t * 0.9); aR = 0.08 - 0.06 * sin(t * 0.9); pDz = -0.012 * abs(w);
    } else if (pose == ${POSE_GUARD}) {
      // Ready: the weapon arm up, feet apart, looking about now and then.
      aL = 0.95; aR = 0.35; pLean = 0.06; pL = 0.22; pR = -0.18;
      headYaw = 0.6 * clamp(sin(t * 0.55) * 2.2, -1.0, 1.0);
    }
    legL = mix(legL, pL, pk); legR = mix(legR, pR, pk);
    armL = mix(armL, aL, pk); armR = mix(armR, aR, pk);
    spread = mix(spread, pSpread, pk); lean = mix(lean, pLean, pk);
    roll = mix(roll, pRoll, pk); nod = mix(nod, pNod, pk); dz = mix(dz, pDz, pk);
    headYaw *= pk; poseTool *= pk;
  }
  float use = max(dig, poseTool); // the tool in the stroke: digging, or a working pose

  vec3 p = aPos;
  // The pick shrinks into the shoulder when the worker is not digging; the box into the chest
  // when it carries nothing (or is digging, falling or drowning).
  if (uTool > 0.5) {
    if (role == 3) p = ${v3(LOAD_ANCHOR)} + (p - ${v3(LOAD_ANCHOR)}) * carry * (band == loadRes ? 1.0 : 0.0) * (1.0 - max(dig, max(fall, drown)));
    else if (part == 4) {
      // The hand weapon (band 1 the spear's parts, band 2 the sword's), shown by the weapon held.
      // Turned about the left hand: a spear carried upright and levelled at the foe in a fight
      // (turned against the arm, so it stays level as the arm thrusts); a sword resting on the
      // shoulder, then following the arm through the swing.
      float show = (band == 1 ? (wcode == 1 ? 1.0 : 0.0) : band == 2 ? (wcode == 2 ? 1.0 : 0.0) : 0.0) * (1.0 - max(fall, drown));
      float hold = band == 1 ? mix(1.45, 0.06 - armL, fk) : mix(2.0, mix(-0.15, -0.85, hitOut), fk);
      p = swing(p, ${v3(HAND_L)}, hold);
      p = ${v3(J.armL)} + (p - ${v3(J.armL)}) * show;
    } else {
      // The tool: 0 none, else 1 + kind * 3 + tier (kind 0 axe, 1 shovel). The bare pick head
      // shows only on a digger with no tool; the handle on a digger or anyone holding a tool.
      int code = int(iPose.w * 255.0 + 0.5);
      int tk = code > 0 ? (code - 1) / 3 : -1;
      int tt = code > 0 ? code - 1 - tk * 3 : 0;
      float hold = code > 0 ? 1.0 : 0.0;
      float show = band == 4 ? use * (1.0 - hold) : band == 5 ? (tk == 0 ? 1.0 : 0.0)
        : band == 6 ? (tk == 1 ? 1.0 : 0.0) : max(use, hold);
      show *= 1.0 - max(fall, drown);
      if (band == 5 || band == 6) vColour = uTier[clamp(tt, 0, 2)];
      // Held upright in the hand while not digging; brought down into the stroke while digging.
      // Held upright beside the right arm (outside the body) while not digging.
      p = swing(p, ${v3(PICK.hand)}, 1.45 * (1.0 - use)) + ${v3(PICK.holdShift)} * (1.0 - use);
      p = ${v3(J.armR)} + (p - ${v3(J.armR)}) * show;
    }
  }
  if (part == 2) p = swing(p, ${v3(J.legL)}, legL);
  else if (part == 3) p = swing(p, ${v3(J.legR)}, legR);
  else if (part == 4) p = swing(tip(p, ${v3(J.armL)}, spread), ${v3(J.armL)}, armL);
  else if (part == 5) p = swing(tip(p, ${v3(J.armR)}, -spread), ${v3(J.armR)}, armR);
  else if (part == 1) p = yaw(swing(p, ${v3(J.neck)}, nod), ${v3(J.neck)}, headYaw);
  // The upper body (everything but the legs) leans about the hips; a negative swing moves
  // what is above the joint forward.
  if (part != 2 && part != 3) p = swing(p, ${v3(J.hip)}, -lean);
  p = tip(p, ${v3(J.hip)}, roll);
  p.z += dz;
  // Dying: the whole figure tips over backward about its heels, lies a moment, then sinks into
  // the ground (the ground's depth hides it: no blending, no speckle).
  if (iDie.x > 0.0) {
    float d = iDie.x, fallK = min(1.0, d / 0.45);
    p = swing(p, vec3(0.0, -0.2, 0.0), 1.5 * (1.0 - (1.0 - fallK) * (1.0 - fallK) * (1.0 - fallK)));
    p.z -= 0.9 * smoothstep(0.6, 1.0, d);
  }
  p *= k; // shrinks away under the pin when far off

  float c = cos(iPlace.w), s = sin(iPlace.w);
  vec3 world = iPlace.xyz + vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
  vWorld = world;
  // The see-through pass is pulled toward the eye along the line of sight (so it lands on the
  // same pixels): the figure's own body and the ground at its feet then no longer count as
  // standing in front of it, only things at least that far in front do.
  vec3 drawn = uSeeThrough > 0.5 ? world + normalize(uEye - world) * 0.9 : world;
  gl_Position = uViewProj * vec4(drawn, 1.0);
}`;

const FIGURE_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vLocal;
flat in vec3 vColour;
flat in float vBand;
flat in float vDetail;
flat in float vUnder;
flat in vec3 vTeam;
flat in float vFlash;
flat in float vDie;
flat in float vVanish;
flat in float vSpark;
uniform float uSeeThrough;
uniform float uTool;
out vec4 outColour;
${VIEW_GLSL}
${LIGHT_GLSL}
void main() {
  CUT_AWAY(vWorld);
  // Leaving the player's sight (the fog of war): the figure dissolves in small specks fixed on
  // its body, more of them as it goes.
  if (vVanish > 0.0) {
    vec3 q = floor(vLocal * 9.0);
    if (fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453) < vVanish) discard;
  }
  if (uSeeThrough > 0.5) { outColour = vec4(mix(vTeam, vec3(1.0), 0.3), 0.36); return; }
  // A dying figure darkens as it sinks away.
  float dim = 1.0 - 0.45 * smoothstep(0.45, 1.0, vDie);
  vec3 col = vColour;
  int band = int(vBand + 0.5);
  if (uTool > 0.5) band = 0; // bands 1 to 3 mean the hand weapon there, not boots, hands and face
  if (band == 1) { if (vLocal.z < ${f(B.boot * s)}) col = ${rgb(C.boot)}; }
  else if (band == 2) { if (vLocal.z < ${f(B.hand * s)}) col = ${rgb(C.skin)}; }
  else if (band == 3 && vDetail > 40.0) {
    // Two eyes painted on the face, only when the figure is big enough for them to show.
    float ex = abs(abs(vLocal.x) - ${f(B.eyeX * s)});
    if (ex < ${f(B.eyeHalf * s)} && vLocal.z > ${f(B.eyeLow * s)} && vLocal.z < ${f(B.eyeHigh * s)}) col = ${rgb(C.eye)};
  }
  // Struck: a red flash, fading.
  col = mix(col, vec3(1.0, 0.36, 0.3), vFlash * 0.8);
  // A smith's blow: the tool flashes hot for a moment (no extra drawing at all).
  if (uTool > 0.5) col = mix(col, vec3(1.0, 0.82, 0.35) * 1.6, vSpark);
  vec3 n = flatNormal(vWorld);
  // A touch brighter than the world, so the small figures read against the ground.
  vec3 c = (lit(col, n) * 1.06 + 0.015 + vFlash * 0.12) * dim;
#ifdef GHOST
  // X-ray: a worker underground glows a little, so it stands out over the plan; one on the
  // surface is a faint shape like the rest of the surface.
  c = vUnder > 0.5 ? c * 1.2 + vec3(0.07, 0.06, 0.03) : mix(uGhost, c, 0.4);
  outColour = vec4(c, 1.0);
#else
  outColour = vec4(hazed(c, vWorld), 1.0);
#endif
}`;

const SHADOW_VS = `#version 300 es
layout(location = 0) in vec2 aCorner;
${INSTANCE_GLSL}
uniform vec2 uShadowShift;
out vec2 vUv;
out float vAlpha;
out vec3 vWorld;
${VIEW_GLSL}
void main() {
  vec4 clipMid;
  float k = figureShare(clipMid);
#ifdef GHOST
  // X-ray: no shadows; instead a soft glow under each worker underground, so it is easy to
  // find from above.
  vUv = aCorner;
  vAlpha = 0.55 * iPose.y;
  if (vAlpha < 0.01) { vWorld = vec3(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vWorld = vec3(iPlace.xy + aCorner * 0.95, iPlace.z);
  gl_Position = uViewProj * vec4(vWorld, 1.0);
  return;
#endif
  // Fainter and wider the higher the worker is above it; none in the water.
  float h = max(iPlace.z - iMore.y, 0.0);
  float a = 0.42 / (1.0 + 0.3 * h) * k * (1.0 - iFlags.w) * (1.0 - iDie.x) * (1.0 - iDie.y);
  vUv = aCorner;
  vAlpha = a;
  if (a < 0.01 || iMore.y < -100.0) { vWorld = vec3(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // Wider than the figure, so it shows around the feet even from above, and pushed a little
  // away from the sun.
  vec2 off = aCorner * (0.5 + 0.05 * min(h, 6.0)) + uShadowShift;
  vec3 world = vec3(iPlace.xy + off, iMore.y + iMore.z * off.x + iMore.w * off.y + 0.06);
  vWorld = world;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const SHADOW_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in float vAlpha;
in vec3 vWorld;
uniform vec3 uEye;
uniform vec2 uFog;
out vec4 outColour;
${VIEW_GLSL}
void main() {
  CUT_AWAY(vWorld);
  float d = dot(vUv, vUv);
  if (d >= 1.0) discard;
  float soft = 1.0 - smoothstep(0.3, 1.0, d); // a dark core with a soft rim
#ifdef GHOST
  outColour = vec4(1.0, 0.93, 0.75, vAlpha * (1.0 - smoothstep(0.0, 1.0, d)));
#else
  float fog = smoothstep(uFog.x, uFog.y, length(uEye - vWorld));
  outColour = vec4(0.08, 0.1, 0.06, vAlpha * soft * (1.0 - fog));
#endif
}`;

const PIN_VS = `#version 300 es
layout(location = 0) in vec2 aCorner;
${INSTANCE_GLSL}
uniform vec2 uPinNdc;   // the pin's width and height in clip units
uniform vec3 uTunic[8];
uniform vec3 uEye;
uniform vec2 uFog;
uniform vec3 uHaze;
uniform vec3 uLoad[${RESOURCES.length}];
out vec2 vPx;          // position inside the pin in CSS pixels, 0 at its point
flat out vec3 vColour;
flat out vec4 vLoad;   // a loaded worker's pin shows a dot of the resource's colour (a = 1)
out float vAlpha;
${VIEW_GLSL}
void main() {
  vec4 clipMid;
  float k = figureShare(clipMid);
  int team = int(iFlags.x * 255.0 + 0.5) & 7;
  vColour = uTunic[team];
  vLoad = iPose.z > 0.002 ? vec4(uLoad[clamp(int(iPose.z * 255.0 + 0.5) - 1, 0, ${RESOURCES.length - 1})], 1.0) : vec4(0.0);
  // Lost in the haze, a pin pales toward the haze colour like everything else, but stays solid.
  float fog = smoothstep(uFog.x, uFog.y, length(uEye - iPlace.xyz));
  vColour = mix(vColour, uHaze, fog * 0.6);
  // As the figure shrinks away, the pin grows in over it and turns solid quickly: a half-
  // transparent pin over grass would read as a different colour.
  float pin = 1.0 - k;
  vAlpha = clamp(pin * 3.0, 0.0, 1.0) * (1.0 - iDie.y);
#ifdef GHOST
  // X-ray: pins of workers on the surface are faint, those underground bright.
  if (iPose.y < 0.5) { vColour = mix(uGhost, vColour, 0.45); vAlpha *= 0.6; }
#endif
  float grow = 0.5 + 0.5 * pin;
  vPx = vec2(aCorner.x * ${f(PIN_W)}, aCorner.y * ${f(PIN_H)});
  vec4 feet = uViewProj * vec4(iPlace.xyz, 1.0);
  if (pin <= 0.0 || feet.w <= 0.0 || IS_CUT_AWAY(iPlace.xyz + vec3(0.0, 0.0, 0.85))) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // The point sits on the feet; the depth is that of the middle of the figure, so the ground
  // it stands on does not cut the pin.
  vec2 ndc = feet.xy / feet.w + aCorner * uPinNdc * grow;
  gl_Position = vec4(ndc, clipMid.z / clipMid.w, 1.0);
}`;

const PIN_FS = `#version 300 es
precision highp float;
in vec2 vPx;
flat in vec3 vColour;
flat in vec4 vLoad;
in float vAlpha;
out vec4 outColour;
void main() {
  // A drop shape: a round head, narrowing to a point at the bottom.
  float r = ${f(PIN_W / 2)};
  vec2 c = vec2(0.0, ${f(PIN_H)} - r);
  float dHead = length(vPx - c) - r;
  float dTail = vPx.y < c.y ? abs(vPx.x) - r * 0.92 * vPx.y / c.y : 1e3;
  float d = min(dHead, dTail);
  float aa = max(fwidth(d), 0.5);
  float inside = 1.0 - smoothstep(-aa, aa, d);
  if (inside <= 0.0) discard;
  // A dark rim for contrast on any ground, a light spot for shape.
  // (Thin and not too dark: in a dense file of workers the pins overlap, and the rims pile up.)
  vec3 col = mix(vColour * 1.12 + 0.06, vColour * 0.55, smoothstep(-1.6, -0.9, d));
  float spot = length(vPx - c - vec2(-r * 0.32, r * 0.3));
  col = mix(col, vec3(1.0), (1.0 - smoothstep(0.6, 1.6, spot)) * 0.55);
  // Carrying: a dot of the load's colour in the head, with a dark ring, so a loaded worker far
  // off is told from an empty one.
  if (vLoad.a > 0.5) {
    float dd = length(vPx - c);
    col = mix(col, vec3(0.08), 1.0 - smoothstep(r * 0.66 - 0.4, r * 0.66 + 0.4, dd));
    col = mix(col, vLoad.rgb, 1.0 - smoothstep(r * 0.5 - 0.4, r * 0.5 + 0.4, dd));
  }
  outColour = vec4(col, inside * vAlpha);
}`;

const QUAD = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
const PIN_QUAD = new Float32Array([-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 1]);
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

/**
 * fv: the fog view (fog.js), or null: another player's worker shows only where the player watches
 * the tile it stands on; it dissolves away over a moment as it leaves (and in as it comes).
 */
export function createFigureLayer(gl, world, look, fv = null) {
  /** Player p's castle (for drawing its waiting workers in front of the door), or null. */
  const castleOfOwner = (p) => {
    const cs = world.castles;
    for (let k = 0; k < cs.length; k++) if (cs[k].owner === p) return cs[k];
    return null;
  };
  // Team colours as flat arrays for the uniforms.
  const tunic = new Float32Array(24), hood = new Float32Array(24), pinColours = new Float32Array(24);
  for (let t = 0; t < 8; t++) {
    const tc = figureTeamColours(t);
    for (let k = 0; k < 3; k++) {
      tunic[t * 3 + k] = tc.tunic[k] / 255;
      hood[t * 3 + k] = tc.hood[k] / 255;
      pinColours[t * 3 + k] = tc.pin[k] / 255;
    }
  }
  // The blob sits a little down-sun of the feet: the sun's direction laid flat on the ground.
  const sun = look.sunDirection, sunFlat = 0.12 / Math.max(0.2, Math.hypot(sun[0], sun[1]));

  const loads = new Float32Array(RESOURCE_COLOURS.flat().map((v) => v / 255));
  const tiers = new Float32Array(PICK.tierColours.flat().map((v) => v / 255));
  const figProgs = createVariants(gl, FIGURE_VS, FIGURE_FS,
    ['uViewProj', 'uPxPerUnit', 'uTime', 'uTool', 'uSeeThrough', 'uPlayer', 'uTunic', 'uHood', 'uLoad', 'uTier', ...LIGHT_UNIFORMS], (p, u) => {
      gl.uniform3fv(u.uTunic, tunic);
      gl.uniform3fv(u.uHood, hood);
      gl.uniform3fv(u.uLoad, loads);
      gl.uniform3fv(u.uTier, tiers);
    });
  const shadowProgs = createVariants(gl, SHADOW_VS, SHADOW_FS,
    ['uViewProj', 'uPxPerUnit', 'uEye', 'uFog', 'uShadowShift'], (p, u) => {
      gl.uniform2f(u.uShadowShift, -sun[0] * sunFlat, -sun[1] * sunFlat);
    });
  const pinProgs = createVariants(gl, PIN_VS, PIN_FS,
    ['uViewProj', 'uPxPerUnit', 'uPinNdc', 'uTunic', 'uEye', 'uFog', 'uHaze', 'uLoad'], (p, u) => {
      gl.uniform3fv(u.uTunic, pinColours);
      gl.uniform3fv(u.uLoad, loads);
      gl.uniform3f(u.uHaze, look.haze[0] / 255, look.haze[1] / 255, look.haze[2] / 255);
    });
  const { program: figProg, u: fu } = figProgs.get(VARIANT_PLAIN);
  const { program: shadowProg, u: su } = shadowProgs.get(VARIANT_PLAIN);
  const { program: pinProg, u: pu } = pinProgs.get(VARIANT_PLAIN);

  const meshVbo = createBuffer(gl, gl.ARRAY_BUFFER, new Uint8Array(MESH.vertices));
  const meshIbo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, MESH.indices);
  const quadVbo = createBuffer(gl, gl.ARRAY_BUFFER, QUAD);
  const pinVbo = createBuffer(gl, gl.ARRAY_BUFFER, PIN_QUAD);
  const quadIbo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, QUAD_INDICES);
  const instances = gl.createBuffer();
  let gpuBytes = 0;

  /** Points the bound vertex array's instance attributes at the records from record `first`. */
  function instanceAttrs(first = 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    const base = first * RECORD_BYTES;
    const attr = (loc, size, type, norm, offset) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, RECORD_BYTES, base + offset);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr(4, 4, gl.FLOAT, false, 0);
    attr(5, 4, gl.FLOAT, false, 16);
    attr(6, 4, gl.UNSIGNED_BYTE, true, 32);
    attr(7, 4, gl.UNSIGNED_BYTE, true, 36);
    attr(8, 4, gl.UNSIGNED_BYTE, true, 40);
    attr(9, 4, gl.UNSIGNED_BYTE, true, 44);
  }

  const figVao = gl.createVertexArray();
  gl.bindVertexArray(figVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, meshVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FIGURE_VERTEX_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, FIGURE_VERTEX_BYTES, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, FIGURE_VERTEX_BYTES, 15);
  instanceAttrs();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshIbo);

  // The picks: the same per-worker records, a second small mesh. (Unbind first: making an index
  // buffer while a vertex array is bound would hand it to that vertex array.)
  gl.bindVertexArray(null);
  const pickVbo = createBuffer(gl, gl.ARRAY_BUFFER, new Uint8Array(PICK_MESH.vertices));
  const pickIbo = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, PICK_MESH.indices);
  const pickVao = gl.createVertexArray();
  gl.bindVertexArray(pickVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, pickVbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FIGURE_VERTEX_BYTES, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, FIGURE_VERTEX_BYTES, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, FIGURE_VERTEX_BYTES, 15);
  instanceAttrs();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, pickIbo);

  const quadVao = (vbo) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    instanceAttrs();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIbo);
    return vao;
  };
  const shadowVao = quadVao(quadVbo);
  const pinVao = quadVao(pinVbo);
  gl.bindVertexArray(null);

  // Records for the graphics card. They are written in slot order with a size class each (0: a
  // figure only, 1: figure and pin blending, 2: a pin only), then sorted into that order in a
  // second buffer, so the figure and shadow draws cover only the first two classes and the pin
  // draw only the last two.
  const RECORD_WORDS = RECORD_BYTES / 4;
  let capacity = 0, rf32 = null, ru8 = null, ru32 = null, sorted32 = null, sorted8 = null, sizeClass = null;
  function growRecords(n) {
    capacity = Math.max(256, n, capacity * 2);
    const buf = new ArrayBuffer(capacity * RECORD_BYTES), out = new ArrayBuffer(capacity * RECORD_BYTES);
    rf32 = new Float32Array(buf); ru8 = new Uint8Array(buf); ru32 = new Uint32Array(buf);
    sorted32 = new Uint32Array(out); sorted8 = new Uint8Array(out);
    sizeClass = new Uint8Array(capacity);
  }
  growRecords(256);
  let figureCount = 0, pinFirst = 0, pinCount = 0, pinBound = 0, diggersInView = 0, carriersInView = 0, toolsInView = 0;

  // Draw each program once now, invisibly (a size of zero on screen). Browsers that translate
  // WebGL to Direct3D finish compiling a shader only when it is first used, which costs a
  // dropped frame; without this, that frame comes the first time a worker walks far enough off
  // to become a pin.
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, instances);
  gpuBytes = capacity * RECORD_BYTES;
  gl.bufferData(gl.ARRAY_BUFFER, gpuBytes, gl.DYNAMIC_DRAW);
  for (const [prog, u, vao, indexCount] of [[figProg, fu, figVao, MESH.indices.length], [shadowProg, su, shadowVao, 6], [pinProg, pu, pinVao, 6]]) {
    gl.useProgram(prog);
    gl.uniform1f(u.uPxPerUnit, 0);
    if (u.uPinNdc) gl.uniform2f(u.uPinNdc, 0, 0);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0, 1);
  }
  gl.bindVertexArray(null);
  gl.useProgram(null);

  // The smoothed drawing state of every worker slot.
  let slots = 0;
  let dx, dy, dz, turn, phase, gait, fall, drown, digging, seen, genSeen, poseId, poseAmt;
  let fightK, flash, lastHealth, lastTeam, lastWeapon, vanish;
  function growSlots(n) {
    const grow = (Old, T) => { const a = new T(n); if (Old) a.set(Old); return a; };
    vanish = grow(vanish, Float32Array);
    dx = grow(dx, Float32Array); dy = grow(dy, Float32Array); dz = grow(dz, Float32Array);
    turn = grow(turn, Float32Array); phase = grow(phase, Float32Array);
    gait = grow(gait, Float32Array); fall = grow(fall, Float32Array); drown = grow(drown, Float32Array);
    digging = grow(digging, Float32Array);
    poseId = grow(poseId, Uint8Array); poseAmt = grow(poseAmt, Float32Array);
    seen = grow(seen, Uint8Array);
    genSeen = grow(genSeen, Uint16Array);
    fightK = grow(fightK, Float32Array); flash = grow(flash, Float32Array);
    lastHealth = grow(lastHealth, Uint8Array); lastTeam = grow(lastTeam, Uint8Array); lastWeapon = grow(lastWeapon, Uint8Array);
    slots = n;
  }

  // The dying figures: a ring of GHOSTS records, each where a worker was last drawn.
  const gX = new Float32Array(GHOSTS), gY = new Float32Array(GHOSTS), gZ = new Float32Array(GHOSTS);
  const gTurn = new Float32Array(GHOSTS), gT0 = new Float64Array(GHOSTS).fill(-1e9);
  const gTeam = new Uint8Array(GHOSTS), gWeapon = new Uint8Array(GHOSTS);
  let ghostNext = 0, ghostsLive = 0, lastCount = 0, clock = 0;
  /** Slot i's worker is gone: if it was in view, above water, it tips over where it was drawn. */
  function addGhost(i) {
    if (dz[i] !== dz[i] || drown[i] > 0.5) return;
    const g = ghostNext;
    ghostNext = (ghostNext + 1) % GHOSTS;
    gX[g] = dx[i]; gY[g] = dy[i]; gZ[g] = dz[i]; gTurn[g] = turn[i]; gT0[g] = clock;
    gTeam[g] = lastTeam[i]; gWeapon[g] = lastWeapon[i];
    ghostsLive = GHOSTS;
  }

  const P = new Float64Array(3), G = new Float64Array(3);
  let pxPerUnit = 1;
  const stats = { drawn: 0, ms: 0 };

  /** Forget a slot's drawing state: a new worker took it (it then appears where it is). */
  function resetSlot(i) { if (i < slots) seen[i] = 0; }

  /**
   * Builds this frame's records. alpha: how far between this tick and the next (0 to 1); dt:
   * seconds since the last frame; cssHeight: the canvas height in CSS pixels.
   */
  function update(cam, alpha, dt, cssHeight) {
    const t0 = performance.now();
    clock = t0 / 1000;
    const ws = world.workers;
    if (ws.capacity > slots) growSlots(ws.capacity);
    if (ws.alive + GHOSTS > capacity) growRecords(ws.alive + GHOSTS);
    if (dt > 0.25) dt = 0.25; else if (!(dt >= 0)) dt = 0;
    const maxStep = MAX_SPEED * dt, zStep = Z_SPEED * dt;
    const turnK = 1 - Math.exp(-TURN_RATE * dt), gaitK = 1 - Math.exp(-GAIT_RATE * dt);
    const poseK = 1 - Math.exp(-POSE_RATE * dt);
    const poseInK = 1 - Math.exp(-POSE_IN * dt), poseOutStep = POSE_OUT * dt;
    const fightRate = 1 - Math.exp(-FIGHT_RATE * dt), flashFade = FLASH_FADE * dt;
    const fogOn = !!(fv && fv.on), vanishStep = dt / VANISH_SECONDS;
    const foe = ws.foe, fightState = ws.fight, health = ws.health, crewOf = ws.crewOf, en = world.engines;
    const planes = cam.planes, e = cam.eye, fw = cam.forward;
    const fogEnd = cam.fogEnd;
    pxPerUnit = cam.proj[5] * cssHeight / 2;
    // Distances at which a figure is PIN_FULL and PIN_ONLY pixels tall.
    const nearFull = 0.95 * HEIGHT * pxPerUnit / PIN_FULL, farOnly = 1.05 * HEIGHT * pxPerUnit / PIN_ONLY;
    const state = ws.state, cells = world.cells, W = world.width;
    let n = 0, dig = 0, carry = 0, tools = 0;
    const gen = ws.gen, loadAmount = ws.loadAmount, loadRes = ws.loadRes;

    // (Up to the last count too: the count shrinks when the last slots die.)
    for (let i = 0, end = Math.max(ws.count, lastCount); i < end; i++) {
      const st = state[i];
      if (st === W_NONE) { if (seen[i]) addGhost(i); seen[i] = 0; continue; }
      // A new worker in the slot (it died and another came out between two frames): start afresh.
      if (genSeen[i] !== gen[i]) { if (seen[i]) addGhost(i); seen[i] = 0; genSeen[i] = gen[i]; }
      // A keep archer (0.1.01) is inside its keep, off the map: not drawn (its x, y, z are the
      // keep's roof); coming out, it appears afresh at the door.
      if (ws.inKeep[i] !== 0) { seen[i] = 0; dz[i] = NaN; continue; }
      // The fog of war (fog.js): another player's worker outside the watched area dissolves away
      // (vanish runs from 0 to 1) and is then not drawn at all; coming into sight, it dissolves in.
      if (fogOn && ws.owner[i] !== fv.player) {
        const shown = visibleTo(fv, SEE_WORKER, ws.owner[i], ws.x[i], ws.y[i]);
        let vn = seen[i] === 0 ? 1 : vanish[i];
        vn = shown ? Math.max(0, vn - vanishStep) : Math.min(1, vn + vanishStep);
        vanish[i] = vn;
        if (vn >= 1) { seen[i] = 0; dz[i] = NaN; continue; }
      } else vanish[i] = 0;
      workerPosition(world, i, alpha, P);
      // Crew standing within their weapon's frame (on its tile, or in front of or behind it along
      // its length) are drawn beside it instead: moved out sideways, square to the way it throws.
      const cw = crewOf[i];
      if (cw >= 0 && cw < en.count && en.state[cw] === ENGINE_READY && ws.moveTicks[i] === 0) {
        const a = ((en.dir[cw] * 45 + en.deg[cw]) * Math.PI) / 180;
        const fx = Math.sin(a), fy = -Math.cos(a), sx = -fy, sy = fx;      // forward, and to its side
        const ox = P[0] - (en.x[cw] + 0.5), oy = P[1] - (en.y[cw] + 0.5);
        const along = ox * fx + oy * fy, across = ox * sx + oy * sy;
        const half = en.kind[cw] === 1 ? 0.95 : 0.9;
        if (Math.abs(across) < half && along > -2.6 && along < 1.8) {
          const want = (across > 0.05 ? 1 : across < -0.05 ? -1 : i & 1 ? 1 : -1) * half;
          P[0] += sx * (want - across); P[1] += sy * (want - across);
        }
      }
      // Waiting at the castle with no job (jobs and rounds), several stand on the one home tile:
      // drawn spread out in front of the door instead, so they can be seen and counted. Drawing
      // only; the worker stays on its tile.
      if (ws.idle[i] !== 0 && ws.moveTicks[i] === 0) {
        const c = castleOfOwner(ws.owner[i]);
        if (c) {
          const out = Math.atan2(c.gateY - c.y, c.gateX - c.x);
          const a = out + ((i * 0.618034) % 1 - 0.5) * 2.4, r = 0.55 + (i % 3) * 0.32;
          P[0] += Math.cos(a) * r; P[1] += Math.sin(a) * r;
        }
      }
      // Spread out on a shared tile (SPREAD_SIDE), turned with its way; not underground, not
      // waiting at the door (spread out there already), not as crew.
      const hsh = Math.imul(i + 1, 2654435761) >>> 0;
      if (ws.idle[i] === 0 && cw < 0 && ws.state[i] !== W_DIG && groundTop(world, ws.y[i] * W + ws.x[i]) <= ws.z[i]) {
        const d = ws.dir[i] & 7, fxd = DIR_DX[d], fyd = DIR_DY[d], fl = Math.hypot(fxd, fyd) || 1;
        // (An even spread over the slots, the plastic-number sequence: neighbours in the crowd differ.)
        const side = ((i * 0.7548777) % 1 - 0.5) * 2 * SPREAD_SIDE, along = ((i * 0.5698403 + 0.5) % 1 - 0.5) * 2 * SPREAD_ALONG;
        P[0] += (fxd * along - fyd * side) / fl; P[1] += (fyd * along + fxd * side) / fl;
      }
      let target = TURN_OF_DIR[ws.dir[i]];
      // It faces its foe while it fights, and its weapon while it serves as crew.
      // Striking a door, a wall, a hut or a weapon (Attack) is drawn as trading blows too.
      const act = ws.action[i];
      const attacking = act === ACT_ATTACK || act === ACT_ATTACK_HUT || act === ACT_ATTACK_ENGINE;
      const fs = attacking && fightState[i] === FIGHT_NONE ? FIGHT_STRIKE : fightState[i];
      if (fs !== FIGHT_NONE && foe[i] !== NO_FOE) {
        const j = workerFromHandle(world, foe[i]);
        if (j >= 0) {
          const fx = (seen[j] ? dx[j] : ws.x[j] + 0.5) - P[0], fy = (seen[j] ? dy[j] : ws.y[j] + 0.5) - P[1];
          if (fx * fx + fy * fy > 0.04) target = Math.atan2(-fx, fy);
        }
      } else if (crewOf[i] >= 0 && crewOf[i] < en.count && en.state[crewOf[i]] === ENGINE_READY) {
        const c = crewOf[i], fx = en.x[c] + 0.5 - P[0], fy = en.y[c] + 0.5 - P[1];
        if (fx * fx + fy * fy > 0.04) target = Math.atan2(-fx, fy);
      }
      // Struck since the last frame: the flash starts.
      const h = health[i];
      if (seen[i] !== 0 && h < lastHealth[i]) flash[i] = 1;
      else if (flash[i] > 0) flash[i] = flash[i] > flashFade ? flash[i] - flashFade : 0;
      lastHealth[i] = h;
      lastTeam[i] = (ws.owner[i] & 7) | (((i * 13) & 31) << 3);
      lastWeapon[i] = ws.weapon[i];
      let x = dx[i], y = dy[i];
      const ox = P[0] - x, oy = P[1] - y, d2 = ox * ox + oy * oy;
      let snapZ = false;
      if (seen[i] === 0 || d2 > SNAP * SNAP) {
        x = P[0]; y = P[1];
        turn[i] = target; phase[i] = ((hsh >>> 16) & 1023) / 1023 * TWO_PI; gait[i] = 0;
        poseId[i] = 0; poseAmt[i] = 0;
        fall[i] = st === W_FALL ? 1 : 0; drown[i] = st === W_DROWN ? 1 : 0;
        digging[i] = st === W_DIG ? 1 : 0;
        fightK[i] = fs === FIGHT_STRIKE ? 1 : fs !== FIGHT_NONE ? 0.6 : 0;
        flash[i] = 0;
        seen[i] = 1; snapZ = true;
      } else {
        // Follow the true place at a capped speed: jumps become short glides.
        let moved;
        if (d2 > maxStep * maxStep) { const d = Math.sqrt(d2); x += ox * maxStep / d; y += oy * maxStep / d; moved = maxStep; }
        else { x = P[0]; y = P[1]; moved = Math.sqrt(d2); }
        // A slower walker (more ticks a tile) takes shorter steps, a quicker one longer.
        const pace = ws.pace ? ws.pace[i] : PACE_DEFAULT;
        const k = pace > 0 ? Math.min(1.4, Math.max(0.7, pace / PACE_DEFAULT)) : 1;
        let ph = phase[i] + moved * STRIDE * k;
        if (ph > TWO_PI) ph -= TWO_PI;
        phase[i] = ph;
        // Turn the short way; a full about-turn goes left or right by the slot number.
        let dt_ = target - turn[i];
        dt_ -= TWO_PI * Math.round(dt_ / TWO_PI);
        if (dt_ > Math.PI - 0.05 || dt_ < 0.05 - Math.PI) dt_ = (i & 1 ? 1 : -1) * Math.abs(dt_);
        let tn = turn[i] + dt_ * turnK;
        if (tn > Math.PI) tn -= TWO_PI; else if (tn < -Math.PI) tn += TWO_PI;
        turn[i] = tn;
        const walking = st === W_WALK && ws.moveTicks[i] > 0 ? 1 : 0;
        gait[i] += (walking - gait[i]) * gaitK;
        fall[i] += ((st === W_FALL ? 1 : 0) - fall[i]) * poseK;
        drown[i] += ((st === W_DROWN ? 1 : 0) - drown[i]) * poseK;
        digging[i] += ((st === W_DIG ? 1 : 0) - digging[i]) * poseK;
        fightK[i] += ((fs === FIGHT_STRIKE ? 1 : fs !== FIGHT_NONE ? 0.6 : 0) - fightK[i]) * fightRate;
      }
      dx[i] = x; dy[i] = y;

      // In view? A sphere around the figure against the six planes, and not past the haze. The
      // simulation's height is close enough for this (the drawn one is within a level of it),
      // so the ground under workers out of view is never looked up.
      const mz = P[2] + 0.85;
      let visible = true;
      for (let k = 0; k < 24; k += 4) {
        if (planes[k] * x + planes[k + 1] * y + planes[k + 2] * mz + planes[k + 3] < -2.2) { visible = false; break; }
      }
      const depth = fw[0] * (x - e[0]) + fw[1] * (y - e[1]) + fw[2] * (mz - e[2]);
      if (!visible || depth > fogEnd) {
        dz[i] = NaN; // not known: taken as it is when the worker comes into view
        continue;
      }
      // Its size class, with a little margin: the shader measures from the drawn height.
      sizeClass[n] = depth < nearFull ? 0 : depth > farOnly ? 2 : 1;

      // Height of the soles, and the ground for the shadow.
      const cur = dz[i];
      if (cur !== cur) snapZ = true;
      let z, shadowZ, slopeX = 0, slopeY = 0;
      if (st === W_FALL) {
        floorBelow(world, x, y, P[2], G);
        shadowZ = G[0]; slopeX = G[1]; slopeY = G[2];
        z = P[2] < shadowZ ? shadowZ : P[2];
      } else if (st === W_DROWN) {
        // Low in the water: shoulders at the surface at first, sinking as the time runs out.
        const tx = ws.x[i], ty = ws.y[i], b = (ty * W + tx) * LEVELS;
        let wz = ws.z[i];
        while (wz < LEVELS && cells[b + wz] === WATER) wz++;
        const left = ws.timer[i] / DROWN_TICKS;
        const zt = wz - 0.12 - 0.92 - 0.6 * (1 - left);
        z = snapZ ? zt : cur + (zt - cur) * poseK;
        shadowZ = -1000;
      } else {
        const zt = standHeight(world, x, y, P[2], G);
        shadowZ = zt; slopeX = G[1]; slopeY = G[2];
        const dzz = zt - cur;
        if (snapZ || dzz > 1.5 || dzz < -1.5) z = zt;
        else z = dzz > zStep ? cur + zStep : dzz < -zStep ? cur - zStep : zt;
      }
      dz[i] = z;

      const o = n * RECORD_FLOATS, ob = n * RECORD_BYTES + 32;
      rf32[o] = x; rf32[o + 1] = y; rf32[o + 2] = z; rf32[o + 3] = turn[i];
      rf32[o + 4] = phase[i]; rf32[o + 5] = shadowZ; rf32[o + 6] = slopeX; rf32[o + 7] = slopeY;
      ru8[ob] = (ws.owner[i] & 7) | (((i * 13) & 31) << 3);
      ru8[ob + 1] = gait[i] * 255;
      ru8[ob + 2] = fall[i] * 255;
      ru8[ob + 3] = drown[i] * 255;
      ru8[ob + 4] = digging[i] * 255;
      if (digging[i] > 0.02 && sizeClass[n] !== 2) dig++;
      // Underground: a roof over its head (the column's top solid cell is above its feet).
      // (Ground only: a worker in its own doorway is not underground.)
      ru8[ob + 5] = groundTop(world, ws.y[i] * W + ws.x[i]) > ws.z[i] ? 255 : 0;
      const carried = loadAmount[i] > 0 ? loadRes[i] + 1 : 0;
      ru8[ob + 6] = carried;
      if (carried && sizeClass[n] !== 2) carry++;
      const tk = ws.toolKind[i];
      ru8[ob + 7] = tk === TOOL_NONE ? 0 : 1 + tk * 3 + ws.toolTier[i];
      if (tk !== TOOL_NONE && sizeClass[n] !== 2) tools++;
      const wk = ws.weapon[i];
      ru8[ob + 8] = wk;
      if (wk !== WEAPON_HANDS && sizeClass[n] !== 2) tools++;
      ru8[ob + 9] = fightK[i] * 255;
      // How far the blow has gone: the blow timer runs down from BLOW_TICKS after each blow.
      const bt = fs === FIGHT_STRIKE ? (attacking && fightState[i] === FIGHT_NONE ? ws.actTimer[i] : ws.blowTimer[i]) - alpha : 0;
      ru8[ob + 10] = bt > 0 ? Math.min(255, (bt / BLOW_TICKS) * 255) : 0;
      ru8[ob + 11] = flash[i] * 255;
      ru8[ob + 12] = 0; ru8[ob + 13] = vanish[i] * 255;
      // The task pose (poses.js): what its action, or its step while it stands, looks like. A
      // new pose waits until the old one has eased out.
      let want = 0;
      {
        const a = ws.action[i];
        let key = '';
        const sl = ws.scroll[i];
        if (sl >= 0 && ws.homeWhy[i] === 0 && ws.idle[i] === 0) {
          const sc = world.scrolls[sl];
          if (sc && ws.step[i] < sc.len[ws.list[i]]) key = KEY_OF(sc.steps[stepBase(ws.list[i], ws.step[i])]);
        }
        const objT = a !== 0 && ws.actTarget[i] >= 0 && ws.actTarget[i] < world.objects.count ? world.objects.type[ws.actTarget[i]] : 0;
        const crew = cw >= 0 && cw < en.count && en.state[cw] === ENGINE_READY;
        want = ws.idle[i] !== 0 ? POSE_IDLE : workerPose(a, objT, key, st === W_WALK && ws.moveTicks[i] > 0, crew);
      }
      if (want === poseId[i]) poseAmt[i] += (1 - poseAmt[i]) * poseInK;
      else if (poseAmt[i] > 0.04) poseAmt[i] = Math.max(0, poseAmt[i] - poseOutStep);
      else { poseId[i] = want; poseAmt[i] = 0; }
      ru8[ob + 14] = poseId[i]; ru8[ob + 15] = poseAmt[i] * 255;
      n++;
    }
    lastCount = ws.count;
    // The dying figures, after the live ones.
    if (ghostsLive > 0) {
      let live = 0;
      for (let g = 0; g < GHOSTS; g++) {
        const age = (clock - gT0[g]) / GHOST_LIFE;
        if (age < 0 || age >= 1) continue;
        live++;
        const x = gX[g], y = gY[g], mz = gZ[g] + 0.85;
        let visible = true;
        for (let k = 0; k < 24; k += 4) {
          if (planes[k] * x + planes[k + 1] * y + planes[k + 2] * mz + planes[k + 3] < -2.2) { visible = false; break; }
        }
        const depth = fw[0] * (x - e[0]) + fw[1] * (y - e[1]) + fw[2] * (mz - e[2]);
        if (!visible || depth > fogEnd || depth > farOnly) continue;
        sizeClass[n] = depth < nearFull ? 0 : 1;
        const o = n * RECORD_FLOATS, ob = n * RECORD_BYTES + 32;
        rf32[o] = x; rf32[o + 1] = y; rf32[o + 2] = gZ[g]; rf32[o + 3] = gTurn[g];
        rf32[o + 4] = 0; rf32[o + 5] = gZ[g]; rf32[o + 6] = 0; rf32[o + 7] = 0;
        ru8[ob] = gTeam[g]; ru8[ob + 1] = 0; ru8[ob + 2] = 0; ru8[ob + 3] = 0;
        ru8[ob + 4] = 0; ru8[ob + 5] = 0; ru8[ob + 6] = 0; ru8[ob + 7] = 0;
        ru8[ob + 8] = gWeapon[g]; ru8[ob + 9] = 0; ru8[ob + 10] = 0; ru8[ob + 11] = 0;
        ru8[ob + 12] = Math.max(1, age * 255); ru8[ob + 13] = 0; ru8[ob + 14] = 0; ru8[ob + 15] = 0;
        if (gWeapon[g] !== WEAPON_HANDS) tools++;
        n++;
      }
      ghostsLive = live;
    }
    // Sort by size class (figures, blending, pins): a counting sort, copying whole records.
    let c0 = 0, c1 = 0;
    for (let r = 0; r < n; r++) { const c = sizeClass[r]; if (c === 0) c0++; else if (c === 1) c1++; }
    let w0 = 0, w1 = c0, w2 = c0 + c1;
    for (let r = 0; r < n; r++) {
      const c = sizeClass[r];
      const to = (c === 0 ? w0++ : c === 1 ? w1++ : w2++) * RECORD_WORDS, from = r * RECORD_WORDS;
      for (let k = 0; k < RECORD_WORDS; k++) sorted32[to + k] = ru32[from + k];
    }
    figureCount = c0 + c1;
    diggersInView = dig;
    carriersInView = carry;
    toolsInView = tools;
    pinFirst = c0;
    pinCount = n - c0;

    if (n > 0) {
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      const bytes = n * RECORD_BYTES;
      if (bytes > gpuBytes) {
        gpuBytes = capacity * RECORD_BYTES;
        gl.bufferData(gl.ARRAY_BUFFER, gpuBytes, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sorted8, 0, bytes);
    }
    stats.drawn = n;
    stats.ms = performance.now() - t0;
  }

  /**
   * In the cutaway the figures (and their pins) are cut one tile nearer the camera than the
   * ground: the workers in the ghost row in front of the cut face are drawn, behind its veil
   * (renderer.js, underground.js). Their blob shadows keep the cut's own plane.
   */
  function figurePlane(u, view) {
    if (u.uCut && view.figurePlane) gl.uniform4fv(u.uCut, view.figurePlane);
  }

  /** The figures themselves: opaque, with the ground's depth. view: see renderer.js. */
  function drawFigures(cam, time, rstats, view = null) {
    if (figureCount === 0) return;
    const { program: fp, u: fu } = view ? figProgs.get(view.variant) : figProgs.get(VARIANT_PLAIN);
    gl.useProgram(fp);
    gl.uniformMatrix4fv(fu.uViewProj, false, cam.viewProj);
    gl.uniform1f(fu.uPxPerUnit, pxPerUnit);
    gl.uniform1f(fu.uTime, time);
    setLightUniforms(gl, fu, cam, look);
    if (view && view.variant !== VARIANT_PLAIN) { setViewUniforms(gl, fu, view); figurePlane(fu, view); }
    gl.bindVertexArray(figVao);
    gl.drawElementsInstanced(gl.TRIANGLES, MESH.indices.length, gl.UNSIGNED_SHORT, 0, figureCount);
    gl.bindVertexArray(null);
    rstats.drawCalls++;
    rstats.triangles += figureCount * MESH.triangles;
    // The picks and loads, only when someone in view digs or carries (so a frame without either
    // costs what it always did). Workers not digging or carrying shrink theirs to nothing.
    if (diggersInView > 0 || carriersInView > 0 || toolsInView > 0) {
      gl.useProgram(fp);
      gl.uniform1f(fu.uTool, 1);
      gl.bindVertexArray(pickVao);
      gl.drawElementsInstanced(gl.TRIANGLES, PICK_MESH.indices.length, gl.UNSIGNED_SHORT, 0, figureCount);
      gl.bindVertexArray(null);
      gl.uniform1f(fu.uTool, 0);
      rstats.drawCalls++;
      rstats.triangles += figureCount * PICK_MESH.triangles;
    }
  }

  /**
   * The see-through pass: player `player`'s figures again, as a faint flat shape, only where
   * something stands in front of them. The caller sets blending on and depth writes off; this
   * reverses the depth test for its draw and puts it back.
   */
  function drawSeeThrough(cam, rstats, view, player) {
    if (figureCount === 0) return;
    const { program: fp, u: fu } = figProgs.get(view.variant);
    gl.useProgram(fp);
    gl.uniformMatrix4fv(fu.uViewProj, false, cam.viewProj);
    gl.uniform1f(fu.uPxPerUnit, pxPerUnit);
    gl.uniform1f(fu.uSeeThrough, 1);
    gl.uniform1f(fu.uPlayer, player);
    gl.uniform3f(fu.uEye, cam.eye[0], cam.eye[1], cam.eye[2]);
    if (view.variant !== VARIANT_PLAIN) { setViewUniforms(gl, fu, view); figurePlane(fu, view); }
    gl.depthFunc(gl.GREATER);
    gl.bindVertexArray(figVao);
    gl.drawElementsInstanced(gl.TRIANGLES, MESH.indices.length, gl.UNSIGNED_SHORT, 0, figureCount);
    gl.bindVertexArray(null);
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(fu.uSeeThrough, 0);
    rstats.drawCalls++;
    rstats.triangles += figureCount * MESH.triangles;
  }

  /** The blob shadows: blended, after everything opaque, without writing depth. */
  function drawShadows(cam, rstats, view = null) {
    if (figureCount === 0) return;
    const { program: sp, u: su } = view ? shadowProgs.get(view.variant) : shadowProgs.get(VARIANT_PLAIN);
    gl.useProgram(sp);
    if (view && view.variant !== VARIANT_PLAIN) setViewUniforms(gl, su, view);
    gl.uniformMatrix4fv(su.uViewProj, false, cam.viewProj);
    gl.uniform1f(su.uPxPerUnit, pxPerUnit);
    gl.uniform3f(su.uEye, cam.eye[0], cam.eye[1], cam.eye[2]);
    gl.uniform2f(su.uFog, cam.fogStart, cam.fogEnd);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-1, -4);
    gl.bindVertexArray(shadowVao);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, figureCount);
    gl.bindVertexArray(null);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    rstats.drawCalls++;
    rstats.triangles += figureCount * 2;
  }

  /** The pins of far-away workers: blended, on top of the water. */
  function drawPins(cam, cssWidth, cssHeight, rstats, view = null) {
    if (pinCount === 0) return;
    const { program: pp, u: pu } = view ? pinProgs.get(view.variant) : pinProgs.get(VARIANT_PLAIN);
    gl.useProgram(pp);
    if (view && view.variant !== VARIANT_PLAIN) { setViewUniforms(gl, pu, view); figurePlane(pu, view); }
    gl.uniformMatrix4fv(pu.uViewProj, false, cam.viewProj);
    gl.uniform1f(pu.uPxPerUnit, pxPerUnit);
    gl.uniform2f(pu.uPinNdc, (2 * PIN_W) / cssWidth, (2 * PIN_H) / cssHeight);
    gl.uniform3f(pu.uEye, cam.eye[0], cam.eye[1], cam.eye[2]);
    gl.uniform2f(pu.uFog, cam.fogStart, cam.fogEnd);
    gl.bindVertexArray(pinVao);
    // WebGL 2 has no "first instance": the pins' attributes start at their first record instead.
    if (pinBound !== pinFirst) { instanceAttrs(pinFirst); pinBound = pinFirst; }
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, pinCount);
    gl.bindVertexArray(null);
    rstats.drawCalls++;
    rstats.triangles += pinCount * 2;
  }

  return {
    update, drawFigures, drawShadows, drawPins, drawSeeThrough, resetSlot, stats,
    /**
     * Where each worker slot was drawn this frame (smoothed): x, y and the height of the soles.
     * z is NaN for a worker out of view. Read only; the arrays are replaced when they grow.
     */
    get drawnX() { return dx; }, get drawnY() { return dy; }, get drawnZ() { return dz; },
    get pxPerUnit() { return pxPerUnit; },
    /** The red flash of a blow on each worker slot (0 to 1): a worker struck just now. Read only. */
    get hitFlash() { return flash; },
    /** How many dying figures are being drawn. */
    get dying() { return ghostsLive; },
  };
}


// Thornveil Tactics — a complete turn-based tactics game in one file.
// Running `node main.ts` writes a self-contained index.html (no network,
// no external assets; every sprite is drawn in code) into
// $MAKEFUN_OUTPUT_DIR, or ./out when that variable is unset.
// The output is byte-identical on every run: nothing here reads the clock,
// the network, or unseeded randomness.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const html = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Thornveil Tactics</title>
<style>
  html,body{margin:0;padding:0;background:#14100c;height:100%;overflow:hidden}
  #wrap{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;
    background:radial-gradient(1200px 700px at 50% 38%,#2b2118 0%,#171209 55%,#0d0a06 100%)}
  canvas{display:block;box-shadow:0 18px 70px rgba(0,0,0,.75),0 0 0 1px #4a3820;border-radius:6px;
    touch-action:none;cursor:pointer}
</style>
</head>
<body>
<div id="wrap"><canvas id="cv" width="1280" height="720"></canvas></div>
<script>
"use strict";
/* ================= Thornveil Tactics =================
   A turn-based tactics game: grid movement with terrain costs and path
   preview, six hero classes with signature abilities, damage forecasts,
   counterattacks, status effects (burn / poison / shield / stun), a
   thinking enemy AI, three campaign maps plus a skirmish mode.
   Mouse, touch and keyboard all play. Sound is synthesized; M mutes. */

var cv = document.getElementById("cv"), ctx = cv.getContext("2d");
var W = 1280, H = 720;
function fit(){ var s = Math.min(innerWidth / W, innerHeight / H);
  cv.style.width = Math.floor(W * s) + "px"; cv.style.height = Math.floor(H * s) + "px"; }
addEventListener("resize", fit); fit();

/* ---------- deterministic helpers ---------- */
function mulberry(seed){ var a = seed >>> 0; return function(){
  a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function tileRand(x, y, salt){ var n = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453;
  return n - Math.floor(n); }
function clamp(v, a, b){ return v < a ? a : v > b ? b : v; }
function manhattan(a, b){ return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
function key(x, y){ return x + "," + y; }

/* ---------- sound (synthesized, optional) ---------- */
var audio = null, muted = false;
function beep(freq, dur, type, vol, slide){
  if (muted) return;
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
    o.type = type || "triangle"; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(vol || 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* sound is optional */ }
}
var SFX = {
  select: function(){ beep(660, .07, "triangle", .05); },
  move:   function(){ beep(330, .09, "sine", .05, 120); },
  hit:    function(){ beep(180, .14, "sawtooth", .09, -90); },
  crit:   function(){ beep(920, .18, "square", .07, -520); },
  miss:   function(){ beep(520, .12, "sine", .05, 260); },
  heal:   function(){ beep(523, .16, "sine", .06); setTimeout(function(){ beep(784, .2, "sine", .06); }, 90); },
  fire:   function(){ beep(140, .3, "sawtooth", .08, 240); },
  die:    function(){ beep(220, .35, "triangle", .08, -160); },
  turn:   function(){ beep(440, .12, "triangle", .06); setTimeout(function(){ beep(587, .14, "triangle", .06); }, 100); },
  win:    function(){ [523,659,784,1046].forEach(function(f,i){ setTimeout(function(){ beep(f,.25,"triangle",.07); }, i*130); }); },
  lose:   function(){ [392,330,262,196].forEach(function(f,i){ setTimeout(function(){ beep(f,.3,"triangle",.07); }, i*150); }); }
};

/* ---------- terrain ---------- */
var TERRAIN = {
  ".": { name:"Plains",  cost:1, def:0, avo:0,  col:"#7d9b4e", col2:"#74924a" },
  "R": { name:"Road",    cost:1, def:0, avo:0,  col:"#b39a68", col2:"#a9905e" },
  "F": { name:"Forest",  cost:2, def:1, avo:20, col:"#4d7038", col2:"#456636" },
  "H": { name:"Hill",    cost:2, def:1, avo:15, col:"#9a8a55", col2:"#8f7f4f" },
  "T": { name:"Fort",    cost:1, def:2, avo:20, col:"#8d8578", col2:"#7f776a", heal:4 },
  "B": { name:"Bridge",  cost:1, def:0, avo:0,  col:"#9a7448", col2:"#8d6a41" },
  "W": { name:"River",   cost:99, def:0, avo:0, col:"#3e6f96", col2:"#38678c" },
  "M": { name:"Peak",    cost:99, def:0, avo:0, col:"#6e6a63", col2:"#625e57" }
};

/* ---------- unit classes ---------- */
var CLASSES = {
  knight:  { name:"Knight",  hp:34, atk:11, def:7, spd:6,  move:5, minR:1, maxR:1, crit:5,
             weapon:"Longsword", ability:"Shield Wall", abDesc:"Gain a 10 HP shield; adjacent allies take -2 damage until your next turn.",
             cloak:"#2e5fa3", trim:"#d8b24a", skin:"#e8b98d", hair:"#4a3220" },
  spear:   { name:"Lancer",  hp:26, atk:10, def:5, spd:7,  move:6, minR:1, maxR:1, crit:10,
             weapon:"War Lance", ability:"Piercing Thrust", abDesc:"Strike through: hits the target and the foe directly behind it.",
             cloak:"#3f7d5a", trim:"#e8e3d0", skin:"#c98d5f", hair:"#1d1d1d" },
  archer:  { name:"Archer",  hp:20, atk:11, def:3, spd:8,  move:5, minR:2, maxR:3, crit:15,
             weapon:"Yew Bow", ability:"Rain of Arrows", abDesc:"Loose at every foe within range 2-3 for 60% damage. No counter.",
             cloak:"#6b8f3e", trim:"#e8dcc0", skin:"#f0c8a0", hair:"#7a4a1f" },
  mage:    { name:"Pyromancer", hp:18, atk:13, def:2, spd:6, move:5, minR:1, maxR:2, crit:10,
             weapon:"Ember Staff", ability:"Fireball", abDesc:"Blast a tile: full damage to the target, half to neighbours, sets burn.",
             cloak:"#8a3b2e", trim:"#f0a24a", skin:"#e8b98d", hair:"#d8d3c8" },
  cleric:  { name:"Cleric",  hp:22, atk:8,  def:4, spd:6,  move:5, minR:1, maxR:2, crit:5,
             weapon:"Dawn Mace", ability:"Mend", abDesc:"Restore 14 HP to an ally within range 3 (or yourself) and cleanse status.",
             cloak:"#e8e0cc", trim:"#d8b24a", skin:"#8a5a3b", hair:"#241a12" },
  rogue:   { name:"Rogue",   hp:21, atk:9,  def:3, spd:11, move:7, minR:1, maxR:1, crit:25,
             weapon:"Twin Daggers", ability:"Venom Strike", abDesc:"Attack that always hits, poisons for 3 turns and may stun (40%).",
             cloak:"#3a3f52", trim:"#9ad1c8", skin:"#d9a06b", hair:"#101820" },
  brute:   { name:"Brute",   hp:32, atk:11, def:4, spd:4,  move:4, minR:1, maxR:1, crit:5,
             weapon:"Maul", ability:"", abDesc:"", cloak:"#7a2e2e", trim:"#c8c0b0", skin:"#b57a4e", hair:"#2a1a10" },
  skirm:   { name:"Skirmisher", hp:20, atk:9, def:3, spd:9, move:6, minR:1, maxR:2, crit:12,
             weapon:"Throwing Axes", ability:"", abDesc:"", cloak:"#5e4a7a", trim:"#d8c8e8", skin:"#e0aa7a", hair:"#3a2a4a" },
  hexer:   { name:"Hexer",   hp:17, atk:12, def:2, spd:6,  move:5, minR:1, maxR:2, crit:8,
             weapon:"Grave Hex", ability:"", abDesc:"", cloak:"#2e2a3e", trim:"#b48ae0", skin:"#cfc4b8", hair:"#17131f" },
  wraith:  { name:"Wraith",  hp:19, atk:10, def:2, spd:10, move:6, minR:1, maxR:1, crit:20,
             weapon:"Soul Rend", ability:"", abDesc:"", cloak:"#24343e", trim:"#7ad1d8", skin:"#b8ccd4", hair:"#0e1a20" },
  boss:    { name:"Thornlord", hp:46, atk:14, def:7, spd:7, move:5, minR:1, maxR:2, crit:15,
             weapon:"Thornblade", ability:"", abDesc:"", cloak:"#4a1f2e", trim:"#e04a6a", skin:"#d9b08c", hair:"#12060c" }
};

/* ---------- maps ---------- */
var MAPS = [
  { id:"ford", title:"I. The Ember Ford", objective:"Rout every foe",
    blurb:"Raiders hold the far bank. Cross the bridge, use the forest, and break them.",
    grid:[
      "....FF....WW..",
      ".FF....HH.WW..",
      "....R.....WW.F",
      ".H..R..FF.WW..",
      "....RRRRRRBB..",
      ".FF.R...F.WW..",
      "....R..HH.WW..",
      "..F.R.....WW.F",
      "....R..FF.WW.."
    ],
    heroes:[["knight",1,4],["spear",2,5],["archer",1,3],["mage",0,5],["cleric",0,4],["rogue",2,3]],
    foes:[["brute",12,4],["skirm",13,2],["skirm",13,6],["hexer",13,4],["wraith",12,3]] },
  { id:"fort", title:"II. Fort Thornveil", objective:"Rout every foe",
    blurb:"The old fort's garrison has turned. Hills and ramparts favour whoever holds them.",
    grid:[
      "..FF....MM....",
      ".F...HH.MM.FF.",
      "....H....F....",
      ".RRRR..TT..F..",
      "....R.TTTT....",
      ".F..R.TTTT.H..",
      "....R..TT..HH.",
      "..FF.R....F...",
      ".....RRRR....."
    ],
    heroes:[["knight",1,4],["spear",2,6],["archer",1,2],["mage",0,6],["cleric",0,4],["rogue",2,2]],
    foes:[["brute",8,4],["brute",8,5],["skirm",10,3],["skirm",10,6],["hexer",9,4],["wraith",11,4],["hexer",11,7]] },
  { id:"throne", title:"III. The Thornlord", objective:"Defeat the Thornlord",
    blurb:"The Thornlord waits on his dais. Fell him and his court scatters — but guard your Knight.",
    grid:[
      "FF....HH....FF",
      ".F..F....F..F.",
      "....WW..WW....",
      ".H..WWBBWW..H.",
      "....WW..WW....",
      ".F....TT....F.",
      "....F.TT.F....",
      "..H...RR...H..",
      "FF....RR....FF"
    ],
    heroes:[["knight",6,8],["spear",5,7],["archer",4,8],["mage",8,8],["cleric",7,8],["rogue",8,7]],
    foes:[["boss",6,1],["hexer",5,1],["hexer",8,1],["wraith",3,3],["wraith",10,3],["brute",6,4],["skirm",3,5],["skirm",10,5]] }
];
var COLS = 14, ROWS = 9, TILE = 54, BX = 26, BY = 92;

/* ---------- game state ---------- */
var G = null;              // current battle, or null on the title screen
var screen = "title";      // title | battle | help | over
var helpFrom = "title";
var difficulty = 1;        // 0 story, 1 veteran, 2 nightmare (skirmish + campaign foe stats)
var campaignDone = {};     // mapId -> best rating letter
try { campaignDone = JSON.parse(localStorage.getItem("thornveil-done") || "{}"); } catch (e) {}
var mouse = { x: -1, y: -1 };
var cursor = { x: 1, y: 4 };       // keyboard cursor tile
var floats = [], particles = [];   // damage numbers, sparks
var shake = 0, banner = null;      // screen shake, phase banner {text, t}
var buttons = [];                  // clickable rects rebuilt every frame
var frame = 0;

function makeUnit(cls, side, x, y, idx){
  var c = CLASSES[cls];
  var hpBonus = side === "foe" ? (difficulty - 1) * 4 : 0;
  var atkBonus = side === "foe" ? difficulty - 1 : 0;
  return { id: side + idx, cls: cls, side: side, x: x, y: y,
    px: x, py: y,                       // pixel-space position (in tiles) for animation
    hp: c.hp + hpBonus, maxHp: c.hp + hpBonus,
    atk: c.atk + atkBonus, def: c.def, spd: c.spd, move: c.move,
    minR: c.minR, maxR: c.maxR, crit: c.crit,
    acted: false, moved: false, alive: true,
    burn: 0, poison: 0, stun: 0, shield: 0, guard: 0, cd: 0,
    lunge: 0, lungeDx: 0, lungeDy: 0, flash: 0 };
}

function startBattle(mapIdx, skirmish){
  var map = MAPS[mapIdx];
  var rng = mulberry(1234567 + mapIdx * 99991 + difficulty * 7919);
  var units = [], i;
  for (i = 0; i < map.heroes.length; i++)
    units.push(makeUnit(map.heroes[i][0], "hero", map.heroes[i][1], map.heroes[i][2], i));
  for (i = 0; i < map.foes.length; i++)
    units.push(makeUnit(map.foes[i][0], "foe", map.foes[i][1], map.foes[i][2], i));
  G = { map: map, mapIdx: mapIdx, skirmish: !!skirmish, units: units, rng: rng,
        turn: 1, phase: "player", sel: null, mode: "idle", // idle|moved|target|ability
        reach: null, path: null, hoverTile: null, forecast: null,
        log: [], anim: null, queue: [], over: null, kills: 0, losses: 0,
        startTile: null };
  screen = "battle";
  cursor = { x: units[0].x, y: units[0].y };
  log("Battle joined — " + map.objective + ".");
  log("Select a hero (blue). Forest & hills blunt enemy blows.");
  showBanner("YOUR TURN");
  SFX.turn();
}
function log(msg){ if (!G) return; G.log.unshift(msg); if (G.log.length > 7) G.log.pop(); }
function showBanner(text){ banner = { text: text, t: 0 }; }
function terrainAt(x, y){ return TERRAIN[G.map.grid[y][x]]; }
function unitAt(x, y){
  for (var i = 0; i < G.units.length; i++){ var u = G.units[i];
    if (u.alive && u.x === x && u.y === y) return u; }
  return null;
}
function heroes(){ return G.units.filter(function(u){ return u.side === "hero" && u.alive; }); }
function foes(){ return G.units.filter(function(u){ return u.side === "foe" && u.alive; }); }
function leader(){ return G.units[0]; }

/* ---------- movement: Dijkstra over terrain costs ---------- */
function reachable(u){
  var dist = {}, prev = {}, open = [{ x: u.x, y: u.y, d: 0 }];
  dist[key(u.x, u.y)] = 0;
  while (open.length){
    var bi = 0;
    for (var i = 1; i < open.length; i++) if (open[i].d < open[bi].d) bi = i;
    var cur = open.splice(bi, 1)[0];
    if (cur.d > dist[key(cur.x, cur.y)]) continue;
    var dirs = [[1,0],[-1,0],[0,1],[0,-1]];
    for (var j = 0; j < 4; j++){
      var nx = cur.x + dirs[j][0], ny = cur.y + dirs[j][1];
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      var cost = terrainAt(nx, ny).cost;
      if (cost >= 99) continue;
      var occ = unitAt(nx, ny);
      if (occ && occ.side !== u.side) continue;          // cannot pass through foes
      var nd = cur.d + cost;
      if (nd > u.move) continue;
      if (dist[key(nx, ny)] === undefined || nd < dist[key(nx, ny)]){
        dist[key(nx, ny)] = nd; prev[key(nx, ny)] = cur;
        open.push({ x: nx, y: ny, d: nd });
      }
    }
  }
  // tiles occupied by anyone (except self) are not valid destinations
  var dest = {};
  for (var k in dist){
    var p = k.split(","), x = +p[0], y = +p[1], o = unitAt(x, y);
    if (!o || o === u) dest[k] = dist[k];
  }
  return { dist: dest, prev: prev };
}
function pathTo(reach, u, tx, ty){
  if (reach.dist[key(tx, ty)] === undefined) return null;
  var path = [{ x: tx, y: ty }], cur = { x: tx, y: ty };
  while (!(cur.x === u.x && cur.y === u.y)){
    cur = reach.prev[key(cur.x, cur.y)];
    if (!cur) return null;
    path.unshift({ x: cur.x, y: cur.y });
  }
  return path;
}
function attackTiles(u, fromX, fromY){
  var out = [];
  for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++){
    var d = Math.abs(x - fromX) + Math.abs(y - fromY);
    if (d >= u.minR && d <= u.maxR) out.push({ x: x, y: y });
  }
  return out;
}
function targetsFrom(u, fromX, fromY){
  return foes().filter(function(f){
    var d = Math.abs(f.x - fromX) + Math.abs(f.y - fromY);
    return u.side === "hero" ? (d >= u.minR && d <= u.maxR) : false;
  });
}
function foeTargetsFrom(u, fromX, fromY){
  return heroes().filter(function(h){
    var d = Math.abs(h.x - fromX) + Math.abs(h.y - fromY);
    return d >= u.minR && d <= u.maxR;
  });
}

/* ---------- combat maths ---------- */
function guardBonus(def){
  // Knight's Shield Wall: adjacent allies of a guarding knight take -2.
  if (def.side !== "hero") return 0;
  for (var i = 0; i < G.units.length; i++){ var u = G.units[i];
    if (u.alive && u.cls === "knight" && u.guard > 0 && u !== def &&
        manhattan(u, def) === 1) return 2; }
  return 0;
}
function forecast(att, def){
  var t = terrainAt(def.x, def.y);
  var dmg = Math.max(1, att.atk - def.def - t.def - guardBonus(def));
  var hit = clamp(92 - t.avo - Math.max(0, def.spd - att.spd) * 2, 35, 100);
  var crit = att.crit + Math.max(0, att.spd - def.spd);
  var dbl = att.spd >= def.spd + 4;
  var counter = null;
  var d = manhattan(att, def);
  if (d >= def.minR && d <= def.maxR){
    var ta = terrainAt(att.x, att.y);
    counter = { dmg: Math.max(1, def.atk - att.def - ta.def - guardBonus(att)),
                hit: clamp(92 - ta.avo - Math.max(0, att.spd - def.spd) * 2, 35, 100),
                crit: def.crit + Math.max(0, def.spd - att.spd),
                dbl: def.spd >= att.spd + 4 };
  }
  return { dmg: dmg, hit: hit, crit: crit, dbl: dbl, counter: counter };
}
function addFloat(x, y, text, col, big){
  floats.push({ x: x, y: y, text: text, col: col, t: 0, big: !!big });
}
function burst(x, y, col, n){
  for (var i = 0; i < (n || 14); i++){
    var a = G.rng() * Math.PI * 2, sp = 0.4 + G.rng() * 1.8;
    particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.7,
                     t: 0, life: 26 + G.rng() * 22, col: col, r: 1.6 + G.rng() * 2.6 });
  }
}
function hurt(u, amount, col){
  if (!u.alive || amount <= 0) return;
  var absorbed = Math.min(u.shield, amount);
  u.shield -= absorbed; amount -= absorbed;
  u.hp -= amount; u.flash = 10;
  addFloat(u.x, u.y - 0.55, absorbed && !amount ? "BLOCKED" : "-" + (amount + absorbed),
           col || "#ffd9d0", amount >= 12);
  burst(u.x + 0.5, u.y + 0.5, col || "#e86a4a", 12);
  if (u.hp <= 0){ u.hp = 0; u.alive = false; SFX.die();
    burst(u.x + 0.5, u.y + 0.5, u.side === "hero" ? "#7ab8e8" : "#e04a6a", 30);
    log(CLASSES[u.cls].name + (u.side === "hero" ? " has fallen!" : " is defeated."));
    if (u.side === "foe") G.kills++; else G.losses++;
  }
}
function healUnit(u, amount){
  var real = Math.min(amount, u.maxHp - u.hp);
  u.hp += real;
  addFloat(u.x, u.y - 0.55, "+" + real, "#9fe8a8", false);
  burst(u.x + 0.5, u.y + 0.5, "#9fe8a8", 10);
  return real;
}
function strike(att, def, fc, opts){
  opts = opts || {};
  att.lunge = 12; att.lungeDx = Math.sign(def.x - att.x); att.lungeDy = Math.sign(def.y - att.y);
  var hitRoll = G.rng() * 100;
  if (!opts.alwaysHit && hitRoll >= fc.hit){
    addFloat(def.x, def.y - 0.55, "MISS", "#cfd8e8", false); SFX.miss();
    log(CLASSES[att.cls].name + " misses " + CLASSES[def.cls].name + ".");
    return false;
  }
  var crit = G.rng() * 100 < fc.crit;
  var dmg = Math.round(fc.dmg * (opts.mult || 1) * (crit ? 1.8 : 1));
  if (crit){ SFX.crit(); shake = Math.max(shake, 5); } else SFX.hit();
  hurt(def, dmg, crit ? "#ffd24a" : undefined);
  if (crit) addFloat(def.x, def.y - 1.05, "CRITICAL!", "#ffd24a", true);
  log(CLASSES[att.cls].name + " hits " + CLASSES[def.cls].name + " for " + dmg + (crit ? " (crit)" : "") + ".");
  return true;
}
/* One full exchange: attacker strikes (twice if much faster), defender
   counterattacks in between if able and still standing. */
function exchange(att, def, opts, done){
  opts = opts || {};
  var fc = forecast(att, def);
  strike(att, def, fc, opts);
  var steps = [];
  if (def.alive && fc.counter && !opts.noCounter)
    steps.push(function(){ strike(def, att, fc.counter, {}); });
  if (fc.dbl && def.alive && att.alive && !opts.single)
    steps.push(function(){ if (def.alive && att.alive) strike(att, def, fc, opts); });
  runSteps(steps, 430, done);
}
function runSteps(steps, gap, done){
  if (!steps.length){ setTimeout(function(){ checkEnd(); if (done) done(); }, gap); return; }
  setTimeout(function(){ steps[0](); runSteps(steps.slice(1), gap, done); }, gap);
}
function checkEnd(){
  if (!G || G.over) return;
  var bossAlive = foes().some(function(f){ return f.cls === "boss"; });
  var hasBoss = G.units.some(function(u){ return u.cls === "boss"; });
  if (!leader().alive) return endBattle(false, "Your Knight has fallen. The veil closes over the field.");
  if (!heroes().length) return endBattle(false, "The company is broken.");
  if (hasBoss && !bossAlive) return endBattle(true, "The Thornlord falls, and his court scatters like ash.");
  if (!foes().length) return endBattle(true, "The field is yours. Thornveil breathes again.");
}
function rating(){
  var score = 100 - (G.turn - 1) * 4 - G.losses * 18 -
    heroes().reduce(function(s, u){ return s + (u.maxHp - u.hp); }, 0) * 0.35;
  return score >= 82 ? "S" : score >= 66 ? "A" : score >= 50 ? "B" : "C";
}
function endBattle(won, text){
  G.over = { won: won, text: text, rating: won ? rating() : null };
  screen = "over";
  if (won){ SFX.win();
    if (!G.skirmish){ campaignDone[G.map.id] = G.over.rating;
      try { localStorage.setItem("thornveil-done", JSON.stringify(campaignDone)); } catch (e) {} }
  } else SFX.lose();
}

/* ---------- player actions ---------- */
function selectUnit(u){
  G.sel = u; G.mode = "idle"; G.forecast = null;
  G.reach = u && !u.moved ? reachable(u) : null;
  G.path = null; SFX.select();
}
function deselect(){ G.sel = null; G.mode = "idle"; G.reach = null; G.path = null; G.forecast = null; }
function finishUnit(u){
  u.acted = true; u.moved = true;
  if (u.cd > 0) u.cd--;
  deselect(); checkEnd();
  if (G && !G.over && heroes().every(function(h){ return h.acted; }))
    log("All heroes have acted — End Turn (E) when ready.");
}
function animateMove(u, path, done){
  G.anim = { u: u, path: path.slice(1), t: 0, done: done };
  SFX.move();
}
function moveSelectedTo(tx, ty){
  var u = G.sel;
  var path = pathTo(G.reach, u, tx, ty);
  if (!path) return;
  G.startTile = { x: u.x, y: u.y };
  u.x = tx; u.y = ty; u.moved = true; G.reach = null; G.path = null;
  animateMove(u, path, function(){
    G.mode = "moved";
    var t = targetsFrom(u, u.x, u.y);
    log(CLASSES[u.cls].name + " moves" + (t.length ? " — choose Attack, Ability, or Wait." : ". No foe in range; Wait or use an ability."));
  });
}
function undoMove(){
  var u = G.sel;
  if (!u || G.mode !== "moved" || !G.startTile) return;
  u.x = G.startTile.x; u.y = G.startTile.y; u.px = u.x; u.py = u.y;
  u.moved = false; G.mode = "idle"; G.reach = reachable(u);
  log("Move undone.");
}
function playerAttack(def){
  var u = G.sel; G.mode = "busy"; G.forecast = null;
  exchange(u, def, {}, function(){ finishUnit(u); });
}
function abilityTargets(u){
  // Returns list of {x,y,unit?} the ability can be aimed at right now.
  var out = [], i, d;
  if (u.cls === "knight") return [{ x: u.x, y: u.y, unit: u, self: true }];
  if (u.cls === "archer"){
    var inRange = foes().filter(function(f){ d = manhattan(u, f); return d >= 2 && d <= 3; });
    return inRange.length ? [{ x: u.x, y: u.y, unit: u, self: true, count: inRange.length }] : [];
  }
  if (u.cls === "cleric"){
    for (i = 0; i < G.units.length; i++){ var a = G.units[i];
      if (a.alive && a.side === "hero" && manhattan(u, a) <= 3 &&
          (a.hp < a.maxHp || a.burn || a.poison)) out.push({ x: a.x, y: a.y, unit: a }); }
    return out;
  }
  // spear / rogue: adjacent foes; mage: foes within 2
  var maxD = u.cls === "mage" ? 2 : 1;
  foes().forEach(function(f){ if (manhattan(u, f) <= maxD) out.push({ x: f.x, y: f.y, unit: f }); });
  return out;
}
function useAbility(target){
  var u = G.sel, def = target.unit;
  G.mode = "busy"; G.forecast = null;
  u.cd = 3;
  if (u.cls === "knight"){
    u.shield += 10; u.guard = 2;
    addFloat(u.x, u.y - 0.55, "SHIELD WALL", "#9ad1ff", true);
    burst(u.x + 0.5, u.y + 0.5, "#9ad1ff", 18); SFX.heal();
    log("Knight raises Shield Wall (+10 shield, guards allies).");
    setTimeout(function(){ finishUnit(u); }, 450);
  } else if (u.cls === "archer"){
    var inRange = foes().filter(function(f){ var d = manhattan(u, f); return d >= 2 && d <= 3; });
    log("Rain of Arrows falls on " + inRange.length + " foe(s)!");
    inRange.forEach(function(f, i){
      setTimeout(function(){ strike(u, f, forecast(u, f), { mult: 0.6 }); }, i * 260);
    });
    setTimeout(function(){ checkEnd(); finishUnit(u); }, inRange.length * 260 + 350);
  } else if (u.cls === "cleric"){
    def.burn = 0; def.poison = 0; def.stun = 0;
    var healed = healUnit(def, 14); SFX.heal();
    log("Cleric mends " + CLASSES[def.cls].name + " for " + healed + " and cleanses status.");
    setTimeout(function(){ finishUnit(u); }, 450);
  } else if (u.cls === "mage"){
    SFX.fire(); shake = Math.max(shake, 6);
    burst(def.x + 0.5, def.y + 0.5, "#f07a2e", 34);
    var fc = forecast(u, def);
    strike(u, def, fc, { mult: 1.15 });
    if (def.alive){ def.burn = 2; addFloat(def.x, def.y - 1.05, "BURNING", "#f0a24a", false); }
    foes().forEach(function(f){
      if (f !== def && manhattan(f, def) === 1){
        hurt(f, Math.max(1, Math.round(fc.dmg * 0.5)), "#f0a24a");
        if (f.alive) f.burn = 2;
      } });
    log("Fireball engulfs " + CLASSES[def.cls].name + " and singes neighbours.");
    setTimeout(function(){ checkEnd(); finishUnit(u); }, 550);
  } else if (u.cls === "spear"){
    var dx = Math.sign(def.x - u.x), dy = Math.sign(def.y - u.y);
    var behind = unitAt(def.x + dx, def.y + dy);
    exchange(u, def, { single: true }, function(){
      if (behind && behind.side === "foe" && behind.alive){
        hurt(behind, Math.max(1, Math.round(forecast(u, behind).dmg * 0.7)), "#c8e8c8");
        log("The lance pierces through to " + CLASSES[behind.cls].name + "!");
      }
      setTimeout(function(){ checkEnd(); finishUnit(u); }, 350);
    });
  } else if (u.cls === "rogue"){
    exchange(u, def, { alwaysHit: true, single: true }, function(){
      if (def.alive){
        def.poison = 3;
        addFloat(def.x, def.y - 1.05, "POISONED", "#9fe86a", false);
        if (G.rng() < 0.4){ def.stun = 1; addFloat(def.x, def.y - 1.5, "STUNNED", "#ffe89a", true); }
        log("Venom courses through " + CLASSES[def.cls].name + ".");
      }
      finishUnit(u);
    });
  }
}

/* ---------- turn flow ---------- */
function tickStatus(side){
  G.units.forEach(function(u){
    if (!u.alive || u.side !== side) return;
    if (u.burn > 0){ u.burn--; addFloat(u.x, u.y - 0.55, "BURN -3", "#f0a24a", false); hurt(u, 3, "#f0a24a"); }
    if (u.alive && u.poison > 0){ u.poison--; addFloat(u.x, u.y - 0.55, "POISON -2", "#9fe86a", false); hurt(u, 2, "#9fe86a"); }
    var t = terrainAt(u.x, u.y);
    if (u.alive && t.heal && u.hp < u.maxHp){ healUnit(u, t.heal); log(CLASSES[u.cls].name + " recovers on the fort."); }
    if (u.guard > 0) u.guard--;
  });
}
function endPlayerTurn(){
  if (!G || G.phase !== "player" || G.anim || G.mode === "busy" || G.over) return;
  deselect();
  G.phase = "enemy";
  showBanner("ENEMY TURN");
  log("— Enemy turn " + G.turn + " —");
  setTimeout(function(){ tickStatus("foe"); checkEnd();
    if (!G.over) runEnemyQueue(foes().slice()); }, 650);
}
function startPlayerTurn(){
  G.turn++; G.phase = "player";
  heroes().forEach(function(h){ h.acted = false; h.moved = false; });
  tickStatus("hero");
  showBanner("YOUR TURN — " + G.turn);
  SFX.turn();
  log("— Turn " + G.turn + " —");
  checkEnd();
}

/* ---------- enemy AI ----------
   Each foe scores every tile it can reach: expected damage dealt (with a
   kill bonus and a preference for wounded / low-defence heroes), minus
   expected counter damage, plus terrain defence, minus a small pull
   toward the nearest hero so the army advances instead of camping. */
function aiPlan(u){
  var reach = reachable(u);
  var best = null;
  for (var k in reach.dist){
    var p = k.split(","), x = +p[0], y = +p[1];
    var t = terrainAt(x, y);
    var targets = foeTargetsFrom(u, x, y);
    var nearest = 99;
    heroes().forEach(function(h){ nearest = Math.min(nearest, Math.abs(h.x - x) + Math.abs(h.y - y)); });
    var score = t.def * 1.6 + t.avo * 0.04 - nearest * 0.55 + G.rng() * 0.4;
    var target = null;
    targets.forEach(function(h){
      var savedX = u.x, savedY = u.y; u.x = x; u.y = y;
      var fc = forecast(u, h); u.x = savedX; u.y = savedY;
      var expected = fc.dmg * fc.hit / 100 * (fc.dbl ? 1.7 : 1) * (1 + fc.crit / 220);
      var s = expected * 2.2;
      if (fc.dmg >= h.hp) s += 26;                       // secure the kill
      if (h.cls === "knight") s += 2.5;                     // hunt the leader
      if (h.cls === "cleric" || h.cls === "mage") s += 3.5; // silence support
      s += (1 - h.hp / h.maxHp) * 6;                      // finish the wounded
      if (fc.counter) s -= fc.counter.dmg * fc.counter.hit / 100 * 1.15;
      if (!target || s > target.score) target = { hero: h, score: s };
    });
    if (target) score += target.score;
    if (u.hp <= u.maxHp * 0.3 && t.heal) score += 9;      // retreat to a fort
    if (!best || score > best.score)
      best = { x: x, y: y, score: score, target: target ? target.hero : null, reach: reach };
  }
  return best;
}
function runEnemyQueue(queue){
  if (!G || G.over) return;
  if (!queue.length){ setTimeout(startPlayerTurn, 500); return; }
  var u = queue[0], rest = queue.slice(1);
  if (!u.alive) return runEnemyQueue(rest);
  if (u.stun > 0){ u.stun--;
    addFloat(u.x, u.y - 0.55, "STUNNED", "#ffe89a", true);
    log(CLASSES[u.cls].name + " is stunned and loses its turn.");
    setTimeout(function(){ runEnemyQueue(rest); }, 550); return; }
  var plan = aiPlan(u);
  var path = pathTo(plan.reach, u, plan.x, plan.y) || [{ x: u.x, y: u.y }];
  u.x = plan.x; u.y = plan.y;
  animateMove(u, path, function(){
    if (plan.target && plan.target.alive && u.alive){
      exchange(u, plan.target, {}, function(){
        checkEnd();
        setTimeout(function(){ runEnemyQueue(rest); }, 260);
      });
    } else {
      setTimeout(function(){ runEnemyQueue(rest); }, 220);
    }
  });
}

/* ---------- drawing helpers ---------- */
function rr(x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function panel(x, y, w, h, fill){
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = 3;
  rr(x, y, w, h, 10); ctx.fillStyle = fill || "#241a10"; ctx.fill();
  ctx.restore();
  rr(x, y, w, h, 10); ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 1.5; ctx.stroke();
  rr(x + 3, y + 3, w - 6, h - 6, 8); ctx.strokeStyle = "rgba(216,178,74,.25)"; ctx.lineWidth = 1; ctx.stroke();
}
function text(str, x, y, size, col, align, bold, font){
  ctx.font = (bold ? "700 " : "") + size + "px " + (font || "Georgia, 'Times New Roman', serif");
  ctx.fillStyle = col || "#f0e6d2"; ctx.textAlign = align || "left"; ctx.textBaseline = "alphabetic";
  ctx.fillText(str, x, y);
}
function wrap(str, x, y, maxW, size, col, lineH){
  ctx.font = size + "px Georgia, serif";
  var words = str.split(" "), line = "", yy = y;
  for (var i = 0; i < words.length; i++){
    var test = line ? line + " " + words[i] : words[i];
    if (ctx.measureText(test).width > maxW && line){
      text(line, x, yy, size, col); line = words[i]; yy += lineH || size + 4;
    } else line = test;
  }
  if (line) text(line, x, yy, size, col);
  return yy;
}
function button(x, y, w, h, label, fn, opts){
  opts = opts || {};
  var hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  var dis = opts.disabled;
  rr(x, y, w, h, 8);
  ctx.fillStyle = dis ? "#3a3128" : opts.primary ? (hover ? "#a87f2e" : "#8a6a24")
    : hover ? "#4a3820" : "#33261a";
  ctx.fill();
  ctx.strokeStyle = dis ? "#55483a" : "#c8a24a"; ctx.lineWidth = hover && !dis ? 2 : 1.2; ctx.stroke();
  text(label, x + w / 2, y + h / 2 + (opts.size || 16) * 0.36, opts.size || 16,
       dis ? "#8a7d6a" : "#f6ecd4", "center", true);
  if (!dis) buttons.push({ x: x, y: y, w: w, h: h, fn: fn });
  return hover;
}
function hpBar(x, y, w, u, hgt){
  ctx.fillStyle = "rgba(10,8,5,.75)"; rr(x - 1, y - 1, w + 2, (hgt || 6) + 2, 3); ctx.fill();
  var frac = clamp(u.hp / u.maxHp, 0, 1);
  ctx.fillStyle = frac > 0.5 ? "#69c24a" : frac > 0.25 ? "#e8b13a" : "#e04a3a";
  if (frac > 0){ rr(x, y, Math.max(3, w * frac), hgt || 6, 2); ctx.fill(); }
  if (u.shield > 0){
    ctx.fillStyle = "#9ad1ff";
    rr(x, y - 4, Math.min(w, w * u.shield / u.maxHp), 3, 1.5); ctx.fill();
  }
}

/* ---------- terrain art (all drawn in code) ---------- */
function drawTile(x, y){
  var ch = G.map.grid[y][x], t = TERRAIN[ch];
  var px = BX + x * TILE, py = BY + y * TILE;
  ctx.fillStyle = (x + y) % 2 ? t.col : t.col2;
  ctx.fillRect(px, py, TILE, TILE);
  var r1 = tileRand(x, y, 1), r2 = tileRand(x, y, 2), r3 = tileRand(x, y, 3);
  ctx.save(); ctx.beginPath(); ctx.rect(px, py, TILE, TILE); ctx.clip();
  if (ch === "." || ch === "F" || ch === "H"){
    ctx.strokeStyle = "rgba(40,70,25,.5)"; ctx.lineWidth = 1.4;
    for (var i = 0; i < 5; i++){
      var gx = px + 6 + tileRand(x, y, 10 + i) * (TILE - 12);
      var gy = py + 10 + tileRand(x, y, 20 + i) * (TILE - 14);
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx - 2, gy - 6);
      ctx.moveTo(gx + 3, gy); ctx.lineTo(gx + 5, gy - 7); ctx.stroke();
    }
  }
  if (ch === "F"){
    [[16,20,13],[34,14,11],[26,34,14],[42,36,10]].forEach(function(tr, i){
      var tx = px + tr[0] + (r1 - .5) * 4, ty = py + tr[1], rad = tr[2];
      ctx.fillStyle = "#4a3420"; ctx.fillRect(tx - 2, ty + rad * .55, 4, 8);
      ctx.fillStyle = i % 2 ? "#2f5c2a" : "#38682f";
      ctx.beginPath(); ctx.arc(tx, ty, rad, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(140,200,110,.55)";
      ctx.beginPath(); ctx.arc(tx - rad * .32, ty - rad * .34, rad * .42, 0, 7); ctx.fill();
    });
  }
  if (ch === "H"){
    ctx.strokeStyle = "rgba(90,72,35,.75)"; ctx.lineWidth = 2.4;
    [0.32, 0.55, 0.78].forEach(function(f){
      ctx.beginPath(); ctx.arc(px + TILE / 2, py + TILE * 1.02, TILE * f, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    });
    ctx.fillStyle = "rgba(240,230,200,.8)";
    ctx.beginPath(); ctx.moveTo(px + 24, py + 14); ctx.lineTo(px + 30, py + 8); ctx.lineTo(px + 36, py + 14); ctx.closePath(); ctx.fill();
  }
  if (ch === "W"){
    ctx.strokeStyle = "rgba(190,225,250,.65)"; ctx.lineWidth = 2;
    for (var wv = 0; wv < 3; wv++){
      var wy = py + 13 + wv * 15, off = Math.sin(frame / 26 + x + wv * 2) * 4;
      ctx.beginPath();
      ctx.moveTo(px + 6 + off, wy); ctx.quadraticCurveTo(px + 18 + off, wy - 5, px + 30 + off, wy);
      ctx.quadraticCurveTo(px + 40 + off, wy + 4, px + 49 + off, wy); ctx.stroke();
    }
  }
  if (ch === "B"){
    ctx.fillStyle = "#7d5a34"; ctx.fillRect(px, py + 4, TILE, TILE - 8);
    ctx.strokeStyle = "rgba(50,32,14,.8)"; ctx.lineWidth = 2;
    for (var b = 0; b < 4; b++){ ctx.beginPath();
      ctx.moveTo(px + 8 + b * 13, py + 4); ctx.lineTo(px + 8 + b * 13, py + TILE - 4); ctx.stroke(); }
    ctx.fillStyle = "#5e4226"; ctx.fillRect(px, py + 2, TILE, 5); ctx.fillRect(px, py + TILE - 7, TILE, 5);
  }
  if (ch === "R"){
    ctx.fillStyle = "rgba(120,95,55,.55)";
    for (var s = 0; s < 6; s++){
      ctx.beginPath();
      ctx.ellipse(px + 8 + tileRand(x, y, 30 + s) * 38, py + 8 + tileRand(x, y, 40 + s) * 38,
                  3.4, 2.2, r2 * 3, 0, 7); ctx.fill();
    }
  }
  if (ch === "T"){
    ctx.strokeStyle = "rgba(60,54,46,.7)"; ctx.lineWidth = 1.6;
    ctx.strokeRect(px + 5, py + 5, TILE - 10, TILE - 10);
    ctx.fillStyle = "#6e665a";
    for (var c = 0; c < 4; c++) ctx.fillRect(px + 5 + c * 12, py + 2, 7, 7);
    ctx.fillStyle = "#d8b24a";
    ctx.beginPath(); ctx.moveTo(px + TILE / 2, py + 12); ctx.lineTo(px + TILE / 2 + 9, py + 16);
    ctx.lineTo(px + TILE / 2, py + 20); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#4a4238"; ctx.beginPath();
    ctx.moveTo(px + TILE / 2, py + 10); ctx.lineTo(px + TILE / 2, py + 26); ctx.stroke();
  }
  if (ch === "M"){
    ctx.fillStyle = "#57534d";
    ctx.beginPath(); ctx.moveTo(px + 4, py + TILE - 4); ctx.lineTo(px + 27, py + 6);
    ctx.lineTo(px + TILE - 4, py + TILE - 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#e8ecf0";
    ctx.beginPath(); ctx.moveTo(px + 19, py + 19); ctx.lineTo(px + 27, py + 6);
    ctx.lineTo(px + 35, py + 19); ctx.lineTo(px + 29, py + 15); ctx.lineTo(px + 25, py + 20);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = "rgba(30,24,14,.28)"; ctx.lineWidth = 1;
  ctx.strokeRect(px + .5, py + .5, TILE - 1, TILE - 1);
  void r3;
}

/* ---------- unit art: a distinct silhouette per class ---------- */
function drawUnit(u, cx, cy, s, opts){
  opts = opts || {};
  var c = CLASSES[u.cls];
  var dim = opts.dim;
  ctx.save();
  ctx.translate(cx, cy); ctx.scale(s, s);
  if (u.flash > 0 && !opts.portrait){ ctx.globalAlpha = 0.55 + 0.45 * Math.sin(frame * 1.4); }
  // shadow + team ring
  ctx.fillStyle = "rgba(0,0,0,.32)";
  ctx.beginPath(); ctx.ellipse(0, 19, 15, 5, 0, 0, 7); ctx.fill();
  if (!opts.portrait){
    ctx.strokeStyle = u.side === "hero" ? "#ffd24a" : "#e04a4a";
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.ellipse(0, 19, 16, 5.6, 0, 0, 7); ctx.stroke();
  }
  var bob = opts.portrait ? 0 : Math.sin(frame / 18 + u.x * 2 + u.y) * 1.1;
  ctx.translate(0, bob);
  var cloak = dim ? "#5a554c" : c.cloak, trim = dim ? "#8a8478" : c.trim;
  // cloak / body
  ctx.fillStyle = cloak;
  ctx.beginPath();
  ctx.moveTo(-11, 19); ctx.quadraticCurveTo(-13, -2, -7, -9);
  ctx.lineTo(7, -9); ctx.quadraticCurveTo(13, -2, 11, 19);
  ctx.quadraticCurveTo(0, 15, -11, 19); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 1.2; ctx.stroke();
  // sash / belt
  ctx.fillStyle = trim; ctx.fillRect(-8, 4, 16, 3.4);
  ctx.fillStyle = "rgba(255,255,255,.16)"; ctx.fillRect(-3, -9, 3, 26);
  // head
  ctx.fillStyle = dim ? "#a89a88" : c.skin;
  ctx.beginPath(); ctx.arc(0, -15, 7.4, 0, 7); ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,.3)"; ctx.lineWidth = 1; ctx.stroke();
  // eyes
  ctx.fillStyle = "#201812";
  ctx.beginPath(); ctx.arc(-2.6, -14.6, 1.05, 0, 7); ctx.arc(2.6, -14.6, 1.05, 0, 7); ctx.fill();
  var hair = dim ? "#6a6258" : c.hair;
  if (u.cls === "knight" || u.cls === "brute"){
    // helm with plume / horns
    ctx.fillStyle = u.cls === "knight" ? "#c8ccd4" : "#6a5a48";
    ctx.beginPath(); ctx.arc(0, -16.5, 8, Math.PI, 0); ctx.fill();
    ctx.fillRect(-8, -17, 16, 2.6);
    if (u.cls === "knight"){
      ctx.strokeStyle = "#2e5fa3"; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(0, -24); ctx.quadraticCurveTo(7, -27, 10, -20); ctx.stroke();
    } else {
      ctx.strokeStyle = "#e8e0cc"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-7, -20); ctx.quadraticCurveTo(-13, -24, -13, -29);
      ctx.moveTo(7, -20); ctx.quadraticCurveTo(13, -24, 13, -29); ctx.stroke();
    }
  } else if (u.cls === "rogue" || u.cls === "hexer" || u.cls === "wraith" || u.cls === "mage"){
    // hood
    ctx.fillStyle = cloak;
    ctx.beginPath(); ctx.moveTo(-9, -8); ctx.quadraticCurveTo(-10, -25, 0, -26);
    ctx.quadraticCurveTo(10, -25, 9, -8); ctx.quadraticCurveTo(0, -13, -9, -8);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = trim; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-9, -8); ctx.quadraticCurveTo(0, -13, 9, -8); ctx.stroke();
    if (u.cls === "wraith"){
      ctx.fillStyle = "rgba(122,209,216,.9)";
      ctx.beginPath(); ctx.arc(-2.6, -14.6, 1.5, 0, 7); ctx.arc(2.6, -14.6, 1.5, 0, 7); ctx.fill();
    }
  } else if (u.cls === "boss"){
    ctx.fillStyle = hair;
    ctx.beginPath(); ctx.arc(0, -17, 7.8, Math.PI * .95, Math.PI * 2.05); ctx.fill();
    ctx.strokeStyle = "#1a0d14"; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(-6, -21); ctx.quadraticCurveTo(-14, -26, -15, -34);
    ctx.moveTo(6, -21); ctx.quadraticCurveTo(14, -26, 15, -34); ctx.stroke();
    ctx.fillStyle = "#e04a6a";
    ctx.beginPath(); ctx.arc(0, -23, 2.6, 0, 7); ctx.fill();
  } else {
    ctx.fillStyle = hair;
    ctx.beginPath(); ctx.arc(0, -17.5, 7.6, Math.PI * .9, Math.PI * 2.1); ctx.fill();
    if (u.cls === "cleric"){ // circlet
      ctx.strokeStyle = "#d8b24a"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, -16, 7.6, Math.PI * 1.05, Math.PI * 1.95); ctx.stroke();
    }
    if (u.cls === "archer"){ // ponytail
      ctx.strokeStyle = hair; ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.moveTo(6, -19); ctx.quadraticCurveTo(12, -10, 10, -1); ctx.stroke();
    }
  }
  // weapons & props
  ctx.lineCap = "round";
  if (u.cls === "knight"){
    ctx.fillStyle = "#2e5fa3"; // shield
    ctx.beginPath(); ctx.moveTo(-16, -6); ctx.lineTo(-7, -8); ctx.lineTo(-7, 6);
    ctx.quadraticCurveTo(-11, 12, -16, 6); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#d8b24a"; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.strokeStyle = "#e8ecf2"; ctx.lineWidth = 3; // sword
    ctx.beginPath(); ctx.moveTo(10, 2); ctx.lineTo(19, -13); ctx.stroke();
    ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(7, -1); ctx.lineTo(13, 4); ctx.stroke();
  } else if (u.cls === "spear"){
    ctx.strokeStyle = "#7a5a34"; ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.moveTo(11, 14); ctx.lineTo(15, -22); ctx.stroke();
    ctx.fillStyle = "#e8ecf2";
    ctx.beginPath(); ctx.moveTo(15, -29); ctx.lineTo(11.5, -20); ctx.lineTo(18.5, -20); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#3f7d5a";
    ctx.beginPath(); ctx.moveTo(15, -20); ctx.lineTo(23, -16); ctx.lineTo(15, -12); ctx.closePath(); ctx.fill();
  } else if (u.cls === "archer"){
    ctx.strokeStyle = "#7a4a1f"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(11, -4, 14, -1.15, 1.15); ctx.stroke();
    ctx.strokeStyle = "rgba(240,235,220,.85)"; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(11 + 14 * Math.cos(-1.15), -4 + 14 * Math.sin(-1.15));
    ctx.lineTo(11 + 14 * Math.cos(1.15), -4 + 14 * Math.sin(1.15)); ctx.stroke();
    ctx.strokeStyle = "#c8b088"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(2, -4); ctx.lineTo(20, -4); ctx.stroke();
  } else if (u.cls === "mage" || u.cls === "hexer"){
    ctx.strokeStyle = "#5e4226"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(12, 16); ctx.lineTo(14, -18); ctx.stroke();
    var orbCol = u.cls === "mage" ? "#f07a2e" : "#b48ae0";
    var glow = 4.6 + Math.sin(frame / 9) * 0.9;
    ctx.fillStyle = orbCol; ctx.globalAlpha = 0.35;
    ctx.beginPath(); ctx.arc(14, -21, glow + 3.4, 0, 7); ctx.fill();
    ctx.globalAlpha = dim ? 0.7 : 1;
    ctx.beginPath(); ctx.arc(14, -21, glow, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.85)";
    ctx.beginPath(); ctx.arc(12.6, -22.6, 1.5, 0, 7); ctx.fill();
    ctx.globalAlpha = 1;
  } else if (u.cls === "cleric"){
    ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.moveTo(11, 8); ctx.lineTo(15, -10); ctx.stroke();
    ctx.fillStyle = "#d8b24a";
    ctx.beginPath(); ctx.arc(15.5, -13, 4.6, 0, 7); ctx.fill();
    ctx.strokeStyle = "#fff2c8"; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(15.5, -20); ctx.lineTo(15.5, -6);
    ctx.moveTo(11, -15); ctx.lineTo(20, -15); ctx.stroke();
  } else if (u.cls === "rogue"){
    ctx.strokeStyle = "#dfe8ee"; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(-10, 4); ctx.lineTo(-17, -4);
    ctx.moveTo(10, 4); ctx.lineTo(17, -4); ctx.stroke();
    ctx.fillStyle = "#9fe86a";
    ctx.beginPath(); ctx.arc(-17, -5, 1.8, 0, 7); ctx.arc(17, -5, 1.8, 0, 7); ctx.fill();
  } else if (u.cls === "brute"){
    ctx.strokeStyle = "#5e4226"; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(11, 8); ctx.lineTo(17, -8); ctx.stroke();
    ctx.fillStyle = "#8a8d94"; rr(11, -19, 13, 12, 3); ctx.fill();
    ctx.strokeStyle = "#55585e"; ctx.lineWidth = 1.4; ctx.stroke();
  } else if (u.cls === "skirm"){
    ctx.strokeStyle = "#7a5a34"; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(10, 6); ctx.lineTo(16, -8); ctx.stroke();
    ctx.fillStyle = "#c8ccd4";
    ctx.beginPath(); ctx.moveTo(16, -14); ctx.quadraticCurveTo(24, -8, 17, -1);
    ctx.quadraticCurveTo(14, -7, 16, -14); ctx.closePath(); ctx.fill();
  } else if (u.cls === "wraith"){
    ctx.strokeStyle = "rgba(122,209,216,.9)"; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(10, 4); ctx.quadraticCurveTo(19, -2, 17, -13); ctx.stroke();
    ctx.fillStyle = "rgba(36,52,62,.55)";
    ctx.beginPath(); ctx.moveTo(-11, 19); ctx.lineTo(-6, 12); ctx.lineTo(-1, 19);
    ctx.lineTo(4, 12); ctx.lineTo(9, 19); ctx.lineTo(11, 19); ctx.lineTo(11, 12);
    ctx.lineTo(-11, 12); ctx.closePath(); ctx.fill();
  } else if (u.cls === "boss"){
    ctx.strokeStyle = "#2a1420"; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(10, 4); ctx.lineTo(20, -16); ctx.stroke();
    ctx.strokeStyle = "#e04a6a"; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(13, -2); ctx.lineTo(16, -8); ctx.moveTo(16, -8); ctx.lineTo(21, -9); ctx.stroke();
    ctx.fillStyle = "#4a1f2e";
    ctx.beginPath(); ctx.moveTo(-11, -6); ctx.quadraticCurveTo(-19, 6, -15, 19);
    ctx.lineTo(-9, 19); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  if (dim && !opts.portrait){
    ctx.fillStyle = "rgba(20,16,10,.28)";
    ctx.beginPath(); ctx.ellipse(cx, cy + 19 * s, 16 * s, 6 * s, 0, 0, 7); ctx.fill();
  }
}

/* ---------- battle screen ---------- */
function tileFromMouse(){
  var x = Math.floor((mouse.x - BX) / TILE), y = Math.floor((mouse.y - BY) / TILE);
  return (x >= 0 && y >= 0 && x < COLS && y < ROWS) ? { x: x, y: y } : null;
}
function drawBattle(){
  // backdrop
  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#241a10"); g.addColorStop(1, "#171008");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // header
  text("THORNVEIL TACTICS", 26, 40, 27, "#e8c86a", "left", true);
  text(G.map.title + "  ·  " + G.map.objective, 26, 66, 16, "#cbb98f");
  var phaseTxt = G.over ? (G.over.won ? "VICTORY" : "DEFEAT")
    : G.phase === "player" ? "Your turn" : "Enemy turn";
  panel(560, 16, 222, 56, G.phase === "player" ? "#2a3a1e" : "#3e1f1a");
  text("TURN " + G.turn, 671, 40, 19, "#f6ecd4", "center", true);
  text(phaseTxt, 671, 62, 14, G.phase === "player" ? "#b8e29a" : "#f0a89a", "center", true);
  text("Heroes " + heroes().length + "   Foes " + foes().length, 800, 40, 16, "#e8dcc0", "left", true);
  text(difficulty === 0 ? "Story" : difficulty === 1 ? "Veteran" : "Nightmare", 800, 62, 13, "#a8946e");
  button(1010, 16, 112, 40, muted ? "Sound: off" : "Sound: on", function(){ muted = !muted; }, { size: 14 });
  button(1132, 16, 122, 40, "How to play", function(){ helpFrom = "battle"; screen = "help"; }, { size: 14 });

  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - .5) * shake, (Math.random() - .5) * shake);
  // board frame
  ctx.fillStyle = "#100b06"; rr(BX - 7, BY - 7, COLS * TILE + 14, ROWS * TILE + 14, 10); ctx.fill();
  ctx.strokeStyle = "#8a6a34"; ctx.lineWidth = 2; ctx.stroke();
  for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++) drawTile(x, y);

  var hover = tileFromMouse();
  // movement / attack highlights
  if (G.sel && G.phase === "player" && !G.anim){
    if (G.mode === "idle" && G.reach){
      for (var k in G.reach.dist){
        var p = k.split(","), hx = +p[0], hy = +p[1];
        if (hx === G.sel.x && hy === G.sel.y) continue;
        ctx.fillStyle = "rgba(90,160,240,.34)";
        ctx.fillRect(BX + hx * TILE + 2, BY + hy * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = "rgba(150,200,255,.65)"; ctx.lineWidth = 1.4;
        ctx.strokeRect(BX + hx * TILE + 2.5, BY + hy * TILE + 2.5, TILE - 5, TILE - 5);
      }
      // attack-range fringe from every reachable tile (threat preview)
      ctx.fillStyle = "rgba(240,90,70,.13)";
      var seen = {};
      for (var k2 in G.reach.dist){
        var q = k2.split(",");
        attackTiles(G.sel, +q[0], +q[1]).forEach(function(t){
          if (seen[key(t.x, t.y)] || G.reach.dist[key(t.x, t.y)] !== undefined) return;
          seen[key(t.x, t.y)] = 1;
          ctx.fillRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
        });
      }
    }
    if (G.mode === "target" || G.mode === "ability"){
      var tiles = G.mode === "target"
        ? targetsFrom(G.sel, G.sel.x, G.sel.y).map(function(f){ return { x: f.x, y: f.y }; })
        : abilityTargets(G.sel);
      tiles.forEach(function(t){
        var pulse = 0.3 + 0.16 * Math.sin(frame / 6);
        ctx.fillStyle = G.mode === "target" ? "rgba(240,70,50," + pulse + ")"
          : "rgba(170,110,240," + pulse + ")";
        ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = G.mode === "target" ? "#ff7a5e" : "#c89af0"; ctx.lineWidth = 2.2;
        ctx.strokeRect(BX + t.x * TILE + 2.5, BY + t.y * TILE + 2.5, TILE - 5, TILE - 5);
      });
    }
    // path preview
    if (G.mode === "idle" && G.reach && hover && G.reach.dist[key(hover.x, hover.y)] !== undefined){
      var path = pathTo(G.reach, G.sel, hover.x, hover.y);
      if (path && path.length > 1){
        ctx.strokeStyle = "#ffe89a"; ctx.lineWidth = 3.4; ctx.setLineDash([2, 7]); ctx.lineCap = "round";
        ctx.beginPath();
        path.forEach(function(pt, i){
          var cxp = BX + pt.x * TILE + TILE / 2, cyp = BY + pt.y * TILE + TILE / 2;
          if (i === 0) ctx.moveTo(cxp, cyp); else ctx.lineTo(cxp, cyp);
        });
        ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = "#ffe89a";
        ctx.beginPath(); ctx.arc(BX + hover.x * TILE + TILE / 2, BY + hover.y * TILE + TILE / 2, 6, 0, 7); ctx.fill();
        ctx.strokeStyle = "#8a6a24"; ctx.lineWidth = 2; ctx.stroke();
      }
    }
  }
  // cursor + hover outlines
  if (hover && G.phase === "player"){
    ctx.strokeStyle = "rgba(255,240,200,.85)"; ctx.lineWidth = 2;
    ctx.strokeRect(BX + hover.x * TILE + 1.5, BY + hover.y * TILE + 1.5, TILE - 3, TILE - 3);
  }
  ctx.strokeStyle = "rgba(255,210,74,.55)"; ctx.lineWidth = 1.6; ctx.setLineDash([5, 5]);
  ctx.strokeRect(BX + cursor.x * TILE + 4, BY + cursor.y * TILE + 4, TILE - 8, TILE - 8);
  ctx.setLineDash([]);

  // units (sorted by row for overlap)
  var sorted = G.units.filter(function(u){ return u.alive; })
    .slice().sort(function(a, b){ return a.py - b.py; });
  sorted.forEach(function(u){
    var cx = BX + (u.px + 0.5) * TILE, cy = BY + (u.py + 0.52) * TILE;
    if (u.lunge > 0){ var f = Math.sin((12 - u.lunge) / 12 * Math.PI) * 13;
      cx += u.lungeDx * f; cy += u.lungeDy * f; }
    if (G.sel === u){
      ctx.strokeStyle = "#ffe89a"; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 20, 20 + Math.sin(frame / 7) * 2, 7.4, 0, 0, 7); ctx.stroke();
    }
    drawUnit(u, cx, cy, 1, { dim: u.side === "hero" && u.acted && G.phase === "player" });
    hpBar(cx - 17, cy + 24, 34, u, 5.5);
    text(u.hp + "", cx + 20, cy + 30, 11, "#fff4dc", "left", true, "Verdana, sans-serif");
    // status pips
    var pips = [];
    if (u.burn > 0) pips.push(["BRN", "#f07a2e"]);
    if (u.poison > 0) pips.push(["PSN", "#7ac74a"]);
    if (u.stun > 0) pips.push(["STN", "#e8c83a"]);
    if (u.shield > 0) pips.push(["SH " + u.shield, "#7ab8e8"]);
    if (u.guard > 0) pips.push(["GRD", "#9ad1ff"]);
    pips.forEach(function(pip, i){
      var pw = 30;
      ctx.fillStyle = "rgba(16,12,8,.82)"; rr(cx - pw / 2, cy - 40 - i * 14, pw, 12, 3); ctx.fill();
      text(pip[0], cx, cy - 30.5 - i * 14, 8.5, pip[1], "center", true, "Verdana, sans-serif");
    });
    if (u.cls === "knight" && u.side === "hero")
      text("★", cx - 24, cy - 22, 15, "#ffd24a", "center", true);
    if (u.cls === "boss")
      text("♛", cx - 24, cy - 22, 16, "#e04a6a", "center", true);
  });
  // particles + floats
  particles.forEach(function(pt){
    ctx.globalAlpha = clamp(1 - pt.t / pt.life, 0, 1);
    ctx.fillStyle = pt.col;
    ctx.beginPath(); ctx.arc(BX + pt.x * TILE, BY + pt.y * TILE, pt.r, 0, 7); ctx.fill();
  });
  ctx.globalAlpha = 1;
  floats.forEach(function(fl){
    var fx = BX + (fl.x + 0.5) * TILE, fy = BY + (fl.y + 0.4) * TILE - fl.t * 0.85;
    ctx.globalAlpha = clamp(1.25 - fl.t / 52, 0, 1);
    ctx.font = "800 " + (fl.big ? 23 : 17) + "px Verdana, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 4; ctx.strokeStyle = "rgba(16,10,6,.9)";
    ctx.strokeText(fl.text, fx, fy);
    ctx.fillStyle = fl.col; ctx.fillText(fl.text, fx, fy);
  });
  ctx.globalAlpha = 1;
  ctx.restore();

  drawSidePanel(hover);
  // bottom log strip
  panel(26, 592, 756, 102, "#1f160d");
  text("BATTLE LOG", 44, 616, 12, "#a8946e", "left", true, "Verdana, sans-serif");
  G.log.slice(0, 4).forEach(function(line, i){
    text(line, 44, 638 + i * 17, 14.5, i === 0 ? "#f0e6d2" : "#bfae8e");
  });
  // phase banner
  if (banner && banner.t < 95){
    var a = banner.t < 14 ? banner.t / 14 : banner.t > 72 ? (95 - banner.t) / 23 : 1;
    ctx.save(); ctx.globalAlpha = clamp(a, 0, 1);
    ctx.fillStyle = "rgba(16,11,6,.78)"; ctx.fillRect(0, 300, W, 86);
    ctx.fillStyle = "#c8a24a"; ctx.fillRect(0, 300, W, 2); ctx.fillRect(0, 384, W, 2);
    text(banner.text, W / 2, 358, 44, "#f6e8c4", "center", true);
    ctx.restore();
  }
}

function unitCard(u, x, y, w){
  var c = CLASSES[u.cls];
  panel(x, y, w, 196, u.side === "hero" ? "#22301e" : "#38201c");
  // portrait medallion
  ctx.save();
  ctx.beginPath(); ctx.arc(x + 58, y + 62, 46, 0, 7); ctx.clip();
  var pg = ctx.createLinearGradient(x, y, x, y + 120);
  pg.addColorStop(0, u.side === "hero" ? "#4a6a3e" : "#5e3430");
  pg.addColorStop(1, "#1c140c"); ctx.fillStyle = pg;
  ctx.fillRect(x + 8, y + 12, 100, 104);
  drawUnit(u, x + 58, y + 78, 1.55, { portrait: true });
  ctx.restore();
  ctx.strokeStyle = u.side === "hero" ? "#ffd24a" : "#e04a4a"; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(x + 58, y + 62, 46, 0, 7); ctx.stroke();
  text(c.name + (u.cls === "knight" ? " ★" : u.cls === "boss" ? " ♛" : ""),
       x + 118, y + 42, 25, "#f6ecd4", "left", true);
  text((u.side === "hero" ? "Hero" : "Foe") + " · " + c.weapon, x + 118, y + 64, 14, "#cbb98f");
  hpBar(x + 118, y + 76, w - 140, u, 11);
  text(u.hp + " / " + u.maxHp + " HP" + (u.shield ? "  (+" + u.shield + " shield)" : ""),
       x + 118, y + 106, 14, "#e8dcc0", "left", true);
  var stats = [["ATK", u.atk], ["DEF", u.def], ["SPD", u.spd], ["MOV", u.move],
               ["RNG", u.minR === u.maxR ? u.minR : u.minR + "-" + u.maxR], ["CRIT", u.crit + "%"]];
  stats.forEach(function(st, i){
    var sx = x + 22 + i * ((w - 40) / 6);
    text(st[0], sx, y + 136, 11, "#a8946e", "left", true, "Verdana, sans-serif");
    text(st[1] + "", sx, y + 158, 19, "#f6ecd4", "left", true);
  });
  var status = [];
  if (u.burn) status.push("Burning " + u.burn);
  if (u.poison) status.push("Poisoned " + u.poison);
  if (u.stun) status.push("Stunned");
  if (u.guard) status.push("Guarding");
  if (u.side === "hero" && c.ability)
    text(c.ability + (u.cd ? "  (ready in " + u.cd + ")" : "  (ready)"),
         x + 22, y + 184, 14.5, u.cd ? "#a8946e" : "#c8a8f0", "left", true);
  else if (status.length)
    text(status.join(" · "), x + 22, y + 184, 14, "#f0c89a", "left", true);
  if (status.length && u.side === "hero")
    text(status.join(" · "), x + w - 22, y + 184, 13, "#f0c89a", "right", true);
}

function drawSidePanel(hover){
  var x = 798, w = 456;
  var hoverUnit = hover ? unitAt(hover.x, hover.y) : null;
  var focus = null;
  if (G.mode === "target" && hoverUnit && hoverUnit.side === "foe") focus = hoverUnit;
  else focus = G.sel || hoverUnit;
  if (focus) unitCard(focus, x, 92, w);
  else {
    panel(x, 92, w, 196, "#241a10");
    text(G.map.title, x + 24, 128, 24, "#f6ecd4", "left", true);
    wrap(G.map.blurb, x + 24, 156, w - 48, 15.5, "#cbb98f", 21);
    text("Objective: " + G.map.objective, x + 24, 224, 16, "#e8c86a", "left", true);
    text("If your Knight ★ falls, the battle is lost.", x + 24, 248, 14.5, "#bfae8e");
    text("Click a hero to move. Blue = reach, red fringe = threat.", x + 24, 270, 14.5, "#bfae8e");
  }
  // forecast / ability description / terrain
  var fy = 300;
  panel(x, fy, w, 150, "#1f160d");
  var fc = null, fcTarget = null;
  if (G.sel && hoverUnit && hoverUnit.side === "foe" &&
      (G.mode === "target" || G.mode === "moved" ||
       (G.mode === "idle" && manhattan(G.sel, hoverUnit) >= G.sel.minR &&
        manhattan(G.sel, hoverUnit) <= G.sel.maxR))){
    fc = forecast(G.sel, hoverUnit); fcTarget = hoverUnit;
  }
  if (fc){
    text("DAMAGE FORECAST", x + 22, fy + 28, 12, "#a8946e", "left", true, "Verdana, sans-serif");
    text(CLASSES[G.sel.cls].name, x + 22, fy + 56, 19, "#b8e29a", "left", true);
    text("→", x + w / 2, fy + 56, 19, "#c8a24a", "center", true);
    text(CLASSES[fcTarget.cls].name, x + w - 22, fy + 56, 19, "#f0a89a", "right", true);
    text(fc.dmg + " dmg" + (fc.dbl ? " ×2" : "") + " · " + fc.hit + "% hit · " + fc.crit + "% crit",
         x + 22, fy + 84, 16.5, "#f6ecd4", "left", true);
    if (fc.dmg * (fc.dbl ? 2 : 1) >= fcTarget.hp + fcTarget.shield)
      text("LETHAL if it lands!", x + 22, fy + 108, 15, "#ffd24a", "left", true);
    if (fc.counter)
      text("Counter: " + fc.counter.dmg + " dmg" + (fc.counter.dbl ? " ×2" : "") +
           " · " + fc.counter.hit + "% hit", x + 22, fy + 132, 15, "#f0c8b8");
    else
      text("No counterattack possible.", x + 22, fy + 132, 15, "#9fe8a8");
  } else if (G.sel && CLASSES[G.sel.cls].ability){
    text("ABILITY — " + CLASSES[G.sel.cls].ability.toUpperCase(), x + 22, fy + 28, 12,
         "#c8a8f0", "left", true, "Verdana, sans-serif");
    wrap(CLASSES[G.sel.cls].abDesc, x + 22, fy + 56, w - 44, 15.5, "#e8dcc0", 21);
    var hint = G.mode === "target" ? "Choose a foe to strike. Esc cancels."
      : G.mode === "ability" ? "Choose the ability's target. Esc cancels."
      : G.mode === "moved" ? "Attack, use the ability, Wait — or Undo the move."
      : "Blue tiles are in reach; hover to preview the path.";
    text(hint, x + 22, fy + 132, 14.5, "#e8c86a", "left", true);
  } else {
    text("TERRAIN & TACTICS", x + 22, fy + 28, 12, "#a8946e", "left", true, "Verdana, sans-serif");
    var lines = ["Forest: +1 DEF, +20 avoid, costs 2 to enter.",
                 "Hill: +1 DEF, +15 avoid, costs 2.  Fort: +2 DEF, heals 4.",
                 "Faster units (SPD +4) strike twice. Counters are real —",
                 "check the forecast before you commit."];
    lines.forEach(function(l, i){ text(l, x + 22, fy + 56 + i * 22, 14.5, "#cbb98f"); });
  }
  if (hover){
    var t = terrainAt(hover.x, hover.y);
    text(t.name + (t.def ? "  +" + t.def + " DEF" : "") + (t.avo ? "  +" + t.avo + " avoid" : "") +
         (t.heal ? "  heals " + t.heal : "") + (t.cost >= 99 ? "  impassable" : ""),
         x + w - 22, fy + 28, 13.5, "#9fc8a8", "right", true);
  }
  // action buttons
  var by = 462, bw = (w - 16) / 2;
  var sel = G.sel, canAct = sel && G.phase === "player" && !G.anim && G.mode !== "busy" && !G.over;
  var atkTargets = canAct ? targetsFrom(sel, sel.x, sel.y) : [];
  var abTargets = canAct && sel.cd === 0 ? abilityTargets(sel) : [];
  button(x, by, bw, 46, "⚔ Attack" + (atkTargets.length ? " (" + atkTargets.length + ")" : ""),
    function(){ G.mode = "target"; SFX.select(); },
    { disabled: !canAct || !atkTargets.length, size: 17 });
  button(x + bw + 16, by, bw, 46,
    sel && CLASSES[sel.cls].ability ? "✦ " + CLASSES[sel.cls].ability : "✦ Ability",
    function(){
      var ts = abilityTargets(sel);
      if (ts.length === 1 && ts[0].self) useAbility(ts[0]);
      else { G.mode = "ability"; SFX.select(); }
    },
    { disabled: !canAct || !abTargets.length, size: 15.5 });
  button(x, by + 56, bw, 42, "Wait", function(){ if (sel) finishUnit(sel); },
    { disabled: !canAct, size: 16 });
  button(x + bw + 16, by + 56, bw, 42, "Undo move", function(){ undoMove(); },
    { disabled: !canAct || G.mode !== "moved", size: 16 });
  button(x, 592, w - 150, 52, "END TURN  (E)", function(){ endPlayerTurn(); },
    { disabled: G.phase !== "player" || !!G.anim || G.mode === "busy" || !!G.over,
      primary: true, size: 19 });
  button(x + w - 134, 592, 134, 52, "Abandon", function(){
    G = null; screen = "title";
  }, { size: 15 });
  text("Arrows/WASD cursor · Enter select · Tab next hero · Esc cancel · H help · M mute",
       x, 672, 12.5, "#8a7a5c", "left", false, "Verdana, sans-serif");
}

/* ---------- title / help / game-over screens ---------- */
function drawBackdrop(){
  var g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#1d2a3e"); g.addColorStop(0.45, "#4a3a52");
  g.addColorStop(0.72, "#8a5a3e"); g.addColorStop(1, "#241a10");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // sun + stars
  ctx.fillStyle = "rgba(255,214,140,.9)";
  ctx.beginPath(); ctx.arc(1060, 150, 44, 0, 7); ctx.fill();
  ctx.fillStyle = "rgba(255,190,110,.25)";
  ctx.beginPath(); ctx.arc(1060, 150, 74, 0, 7); ctx.fill();
  for (var i = 0; i < 90; i++){
    ctx.globalAlpha = 0.25 + tileRand(i, 7, 3) * 0.7;
    ctx.fillStyle = "#f6ecd4";
    ctx.fillRect(tileRand(i, 1, 1) * W, tileRand(i, 2, 2) * 260, 2, 2);
  }
  ctx.globalAlpha = 1;
  // mountain ridges
  [[330, "#3a3049", 130], [420, "#2c2438", 170], [520, "#1f1a28", 210]].forEach(function(ridge, ri){
    ctx.fillStyle = ridge[1]; ctx.beginPath(); ctx.moveTo(0, H);
    for (var x = 0; x <= W; x += 64){
      var peak = ridge[0] - tileRand(x / 64, ri, 5) * ridge[2];
      ctx.lineTo(x + 32, peak); ctx.lineTo(x + 64, ridge[0] - tileRand(x / 64 + 9, ri, 6) * ridge[2] * 0.5);
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  });
  // pine forest silhouette
  ctx.fillStyle = "#141c14";
  for (var px = 6; px < W; px += 34){
    var th = 46 + tileRand(px, 3, 8) * 58, ty = H - 6;
    ctx.beginPath();
    ctx.moveTo(px, ty); ctx.lineTo(px + 13, ty - th); ctx.lineTo(px + 26, ty);
    ctx.closePath(); ctx.fill();
    ctx.fillRect(px + 11, ty - 8, 4, 10);
  }
}
function miniMap(map, x, y, w){
  var tw = w / COLS, th = tw * 0.92;
  for (var yy = 0; yy < ROWS; yy++) for (var xx = 0; xx < COLS; xx++){
    ctx.fillStyle = TERRAIN[map.grid[yy][xx]].col;
    ctx.fillRect(x + xx * tw, y + yy * th, tw - 0.6, th - 0.6);
  }
  map.heroes.forEach(function(h){
    ctx.fillStyle = "#ffd24a"; ctx.beginPath();
    ctx.arc(x + (h[1] + .5) * tw, y + (h[2] + .5) * th, 3.4, 0, 7); ctx.fill();
  });
  map.foes.forEach(function(f){
    ctx.fillStyle = "#e04a4a"; ctx.beginPath();
    ctx.arc(x + (f[1] + .5) * tw, y + (f[2] + .5) * th, 3.4, 0, 7); ctx.fill();
  });
  return ROWS * th;
}
function drawTitle(){
  drawBackdrop();
  text("THORNVEIL", W / 2, 118, 84, "#f6e8c4", "center", true);
  text("T A C T I C S", W / 2, 162, 34, "#e8c86a", "center", true);
  text("Six heroes. Three battlefields. Every blow answered — plan the counter before you strike.",
       W / 2, 198, 17.5, "#e8dcc0", "center");
  // hero parade
  ["knight","spear","archer","mage","cleric","rogue"].forEach(function(cls, i){
    var fake = makeUnit(cls, "hero", i, 0, i);
    drawUnit(fake, 430 + i * 84, 262, 1.25, { portrait: true });
  });
  // difficulty
  text("DIFFICULTY", 330, 336, 13, "#cbb98f", "right", true, "Verdana, sans-serif");
  ["Story", "Veteran", "Nightmare"].forEach(function(label, i){
    var bx = 348 + i * 168;
    var active = difficulty === i;
    button(bx, 312, 156, 40, (active ? "◆ " : "") + label,
      function(){ difficulty = i; SFX.select(); },
      { size: 16, primary: active });
  });
  button(868, 312, 150, 40, "How to play", function(){ helpFrom = "title"; screen = "help"; }, { size: 16 });
  // map cards
  MAPS.forEach(function(map, i){
    var x = 92 + i * 378, y = 370, w = 340, h = 294;
    var hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
    panel(x, y, w, h, hover ? "#322412" : "#241a10");
    if (hover){ rr(x, y, w, h, 10); ctx.strokeStyle = "#ffd24a"; ctx.lineWidth = 2.4; ctx.stroke(); }
    text(map.title, x + 22, y + 38, 21, "#f6ecd4", "left", true);
    var done = campaignDone[map.id];
    if (done) text("Cleared · " + done, x + w - 22, y + 38, 15, "#9fe8a8", "right", true);
    var mh = miniMap(map, x + 22, y + 52, w - 44);
    text("Objective: " + map.objective, x + 22, y + 66 + mh, 15, "#e8c86a", "left", true);
    wrap(map.blurb, x + 22, y + 90 + mh, w - 44, 13.5, "#cbb98f", 17);
    buttons.push({ x: x, y: y, w: w, h: h, fn: function(){ startBattle(i, false); } });
  });
  text("Click a battlefield to begin · Skirmish: press 1 / 2 / 3 for a one-off battle on that map · M mutes",
       W / 2, 688, 14.5, "#d8c8a8", "center");
}
function drawHelp(){
  if (helpFrom === "battle" && G) drawBattle(); else drawTitle();
  ctx.fillStyle = "rgba(10,7,4,.72)"; ctx.fillRect(0, 0, W, H);
  panel(190, 56, 900, 608, "#241a10");
  text("HOW TO PLAY", W / 2, 112, 36, "#f6e8c4", "center", true);
  var colA = [
    ["Your turn", "Click a hero (gold ring). Blue tiles are in reach — terrain costs movement: forest and hills cost 2, rivers and peaks are impassable. Hover to preview the path, click to move, then Attack, use an Ability, Wait, or Undo."],
    ["Combat", "Hovering a foe shows the forecast: damage, hit %, crit %, a ×2 if you are much faster (SPD +4), and the counterattack you will eat. Archers strike at range 2–3 and cannot counter up close."],
    ["Terrain", "Forest +1 DEF/+20 avoid · Hill +1/+15 · Fort +2/+20 and heals 4 each turn. Standing in the open is how heroes die."]
  ];
  var colB = [
    ["Abilities (3-turn cooldown)", "Knight Shield Wall guards allies · Lancer pierces through · Archer rains arrows on all in range · Pyromancer's Fireball burns a cluster · Cleric mends and cleanses · Rogue poisons and may stun."],
    ["Status", "Burn −3 and Poison −2 tick at the start of the victim's turn. Stunned foes lose their turn. Shields absorb damage before HP."],
    ["Winning", "Rout the foe — or fell the Thornlord on map III. If your Knight ★ falls, the battle is lost. The enemy hunts wounded heroes and your Cleric: screen them."]
  ];
  function column(items, x){
    var y = 152;
    items.forEach(function(it){
      text(it[0], x, y, 18, "#e8c86a", "left", true); y += 8;
      y = wrap(it[1], x, y + 18, 392, 14.5, "#e8dcc0", 20) + 34;
    });
  }
  column(colA, 232); column(colB, 656);
  text("Mouse / touch, or arrows + Enter · Tab cycles heroes · E ends turn · Esc cancels · M mutes",
       W / 2, 600, 14.5, "#cbb98f", "center");
  button(W / 2 - 90, 616, 180, 42, "Back", function(){ screen = helpFrom; }, { primary: true, size: 17 });
}
function drawOver(){
  drawBattle();
  ctx.fillStyle = "rgba(10,7,4,.66)"; ctx.fillRect(0, 0, W, H);
  panel(340, 150, 600, 420, G.over.won ? "#24301c" : "#38201c");
  text(G.over.won ? "VICTORY" : "DEFEAT", W / 2, 232, 58,
       G.over.won ? "#b8e29a" : "#f0a89a", "center", true);
  wrap(G.over.text, 400, 272, 480, 17, "#e8dcc0", 23);
  if (G.over.won){
    text(G.over.rating, W / 2, 392, 84, "#ffd24a", "center", true);
    text("battle rating", W / 2, 418, 14, "#cbb98f", "center");
  }
  text("Turns " + G.turn + "   ·   Foes felled " + G.kills + "   ·   Heroes lost " + G.losses,
       W / 2, 458, 17, "#f6ecd4", "center", true);
  var bx = 400;
  if (G.over.won && !G.skirmish && G.mapIdx < MAPS.length - 1){
    button(bx, 492, 180, 48, "Next battle ▸", function(){ startBattle(G.mapIdx + 1, false); },
      { primary: true, size: 16.5 }); bx += 196;
  }
  button(bx, 492, 150, 48, "Replay", function(){ startBattle(G.mapIdx, G.skirmish); }, { size: 16.5 });
  button(bx + 166, 492, 150, 48, "Title", function(){ G = null; screen = "title"; }, { size: 16.5 });
}

/* ---------- input ---------- */
function canvasPos(e){
  var r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
cv.addEventListener("pointermove", function(e){ mouse = canvasPos(e); });
cv.addEventListener("pointerdown", function(e){
  mouse = canvasPos(e);
  for (var i = buttons.length - 1; i >= 0; i--){
    var b = buttons[i];
    if (mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h){
      b.fn(); return;
    }
  }
  if (screen !== "battle" || !G || G.phase !== "player" || G.anim || G.mode === "busy" || G.over) return;
  var t = tileFromMouse();
  if (!t) return;
  cursor = { x: t.x, y: t.y };
  handleTileClick(t.x, t.y);
});
function handleTileClick(x, y){
  var u = unitAt(x, y);
  if (G.mode === "target"){
    if (u && u.side === "foe" && targetsFrom(G.sel, G.sel.x, G.sel.y).indexOf(u) >= 0)
      return playerAttack(u);
    G.mode = G.sel.moved ? "moved" : "idle"; return;
  }
  if (G.mode === "ability"){
    var ts = abilityTargets(G.sel);
    for (var i = 0; i < ts.length; i++)
      if (ts[i].x === x && ts[i].y === y) return useAbility(ts[i]);
    G.mode = G.sel.moved ? "moved" : "idle"; return;
  }
  if (u && u.side === "hero" && !u.acted && u !== G.sel) return selectUnit(u);
  if (G.sel && !G.sel.moved && G.reach && G.reach.dist[key(x, y)] !== undefined &&
      !(x === G.sel.x && y === G.sel.y)) return moveSelectedTo(x, y);
  if (G.sel && u && u.side === "foe"){
    // clicked a foe in weapon range without pressing Attack first
    if (targetsFrom(G.sel, G.sel.x, G.sel.y).indexOf(u) >= 0) return playerAttack(u);
  }
  if (u && u.side === "hero" && u.acted) { selectUnit(u); G.reach = null; return; }
  if (!u) deselect();
}
addEventListener("keydown", function(e){
  var k = e.key.toLowerCase();
  if (k === "m"){ muted = !muted; return; }
  if (screen === "title"){
    if (k === "1" || k === "2" || k === "3") startBattle(+k - 1, true);
    if (k === "h"){ helpFrom = "title"; screen = "help"; }
    return;
  }
  if (screen === "help"){ if (k === "escape" || k === "h" || k === "enter") screen = helpFrom; return; }
  if (screen === "over"){ if (k === "escape"){ G = null; screen = "title"; } return; }
  if (screen !== "battle" || !G) return;
  if (k === "h"){ helpFrom = "battle"; screen = "help"; return; }
  if (k === "e"){ endPlayerTurn(); return; }
  if (k === "escape"){
    if (G.mode === "target" || G.mode === "ability") G.mode = G.sel && G.sel.moved ? "moved" : "idle";
    else deselect();
    return;
  }
  if (k === "tab"){
    e.preventDefault();
    var ready = heroes().filter(function(h){ return !h.acted; });
    if (ready.length){
      var idx = G.sel ? ready.indexOf(G.sel) : -1;
      var nxt = ready[(idx + 1) % ready.length];
      cursor = { x: nxt.x, y: nxt.y }; selectUnit(nxt);
    }
    return;
  }
  var dx = 0, dy = 0;
  if (k === "arrowleft" || k === "a") dx = -1;
  if (k === "arrowright" || k === "d") dx = 1;
  if (k === "arrowup" || k === "w") dy = -1;
  if (k === "arrowdown" || k === "s") dy = 1;
  if (dx || dy){
    e.preventDefault();
    cursor.x = clamp(cursor.x + dx, 0, COLS - 1);
    cursor.y = clamp(cursor.y + dy, 0, ROWS - 1);
    mouse = { x: BX + cursor.x * TILE + TILE / 2, y: BY + cursor.y * TILE + TILE / 2 };
    return;
  }
  if ((k === "enter" || k === " ") && G.phase === "player" && !G.anim && G.mode !== "busy"){
    e.preventDefault();
    handleTileClick(cursor.x, cursor.y);
  }
});

/* ---------- main loop ---------- */
function update(){
  frame++;
  if (banner) banner.t++;
  if (shake > 0) shake *= 0.82;
  floats = floats.filter(function(f){ f.t++; return f.t < 58; });
  particles = particles.filter(function(p){
    p.t++; p.x += p.vx / TILE; p.y += p.vy / TILE; p.vy += 0.045;
    return p.t < p.life;
  });
  if (G){
    G.units.forEach(function(u){ if (u.flash > 0) u.flash--; if (u.lunge > 0) u.lunge--; });
    if (G.anim){
      var a = G.anim;
      if (!a.path.length){ var done = a.done; G.anim = null; if (done) done(); }
      else {
        var target = a.path[0];
        var ddx = target.x - a.u.px, ddy = target.y - a.u.py;
        var dist = Math.hypot(ddx, ddy), step = 0.14;
        if (dist <= step){ a.u.px = target.x; a.u.py = target.y; a.path.shift(); }
        else { a.u.px += ddx / dist * step; a.u.py += ddy / dist * step; }
      }
    }
  }
}
function draw(){
  buttons = [];
  if (screen === "title") drawTitle();
  else if (screen === "help") drawHelp();
  else if (screen === "over" && G) drawOver();
  else if (G) drawBattle();
  else drawTitle();
}
function loop(){ update(); draw(); requestAnimationFrame(loop); }
loop();
/* Small hook so automated playtests can drive the real game. */
window.__thornveil = { start: startBattle, state: function(){ return G; },
  screen: function(){ return screen; }, click: handleTileClick,
  endTurn: endPlayerTurn, select: selectUnit };
</script>
</body>
</html>
`;

const outDir = process.env.MAKEFUN_OUTPUT_DIR || join(process.cwd(), "out");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "index.html"), html, "utf8");
console.log("Thornveil Tactics written to " + join(outDir, "index.html") +
  " (" + Buffer.byteLength(html, "utf8") + " bytes). Open it in a browser to play.");

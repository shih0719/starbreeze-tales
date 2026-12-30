import * as THREE from 'three';
import GUI from 'lil-gui';
import { T, DEFAULTS, assignDeep } from './tuning';
import { Input } from './core/input';
import { TouchControls, useTouch } from './ui/touch';
import { CameraZoom } from './view/cameraZoom';
import { TimeCtl } from './core/time';
import { FixedStep } from './core/loop';
import { Sfx } from './core/sfx';
import { Fx } from './render/fx';
import { Hud, formatTime } from './ui/hud';
import { Menu } from './ui/menu';
import { Camp } from './ui/camp';
import { AppearanceEditor } from './ui/appearance';
import { PracticePanel, trainingDummy } from './ui/practice';
import { progressText } from './progress/talents';
import { renderExploration } from './render/exploration';
import { explorationPrompt } from './progress/explorationPrompt';
import { Profile, newSave } from './progress/profile';
import { difficulties, levels, unlocked, type Difficulty } from './sim/wilderness/roster';
import { commitMap, commitChest, commitMilestone, cancelDiscovery, commitDiscovery, commitKills, loadSave, writeSave } from './progress/save';
import { CREST_IDS } from './progress/build';
import { bossLoot, itemName, itemText, materials, weaponFor } from './progress/smith';
import { CREST_ICON, ENCHANT_ICON, ENCHANT_NAME } from './progress/text';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './sim/world';
import { DummySim } from './sim/dummy';
import { MobSim } from './sim/mob';
import { BossSim } from './sim/boss';
import { BOSS_INFO, type MapBossKind } from './sim/bosses/info';
import { MapBossSim } from './sim/bosses/mapBoss';
import { loadBossModel } from './render/bossModel';
import { createMapBossView } from './view/bosses';
import { STAGE, trialName, TRIAL_KINDS, type TrialKind } from './sim/trial';
import { HUB, inCircle } from './sim/trialMap';
import { lit, STATIONS, stationAt } from './sim/orbit';
import { HALL_HALF } from './sim/dungeon';
import type { WhirlwindSim } from './sim/whirlwind';
import type { FireZoneSim } from './sim/effects';
import type { EnemySim, MobKind } from './sim/enemy';
import type { ProjectileSim } from './sim/projectile';
import { PartyView } from './view/partyView';
import type { EnemyView } from './view/enemyView';
import { DummyView } from './view/dummyView';
import { MobView } from './view/mobView';
import { BossView } from './view/bossView';
import { WhirlwindView } from './view/whirlwindView';
import { ProjectileView } from './view/projectileView';
import { ZoneView } from './view/zoneView';
import type { TrialView } from './view/trialView';
import type { TrialEffects } from './view/trialEffects';
import type { HarborView } from './view/harborView';
import type { OrbitView } from './view/orbitView';
import type { DungeonView } from './view/dungeonView';
import type { ForestView } from './view/forestView';
import { forestExploration, MAPS, type Exploration } from './sim/forest';
import { attachPresentation } from './view/presentation';
import { MATE_ID, mateInput } from './sim/mate';
import { buildArena } from './world/arena';
import { Lobby } from './ui/lobby';
import { BackgroundTicker } from './core/ticker';

// ───────────── 渲染基礎 ─────────────
const app = document.getElementById('app')!;
const mobile = useTouch();
const renderer = new THREE.WebGLRenderer({ antialias: !mobile });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
app.appendChild(renderer.domElement);

const SKY = 0xa8dcff;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 45, 110);

// 固定斜視角鏡頭
// 直向螢幕放寬視角，讓左右兩側的攻擊預警提早進入畫面。
const cameraFov = () => mobile ? 34 * THREE.MathUtils.clamp(window.innerHeight / window.innerWidth, 1, 1.65) : 34;
const camera = new THREE.PerspectiveCamera(cameraFov(), window.innerWidth / window.innerHeight, 0.1, 300);
const CAM_OFFSET = new THREE.Vector3(0, 12, 15.5);
const playerZoom = new CameraZoom();

scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x9bc27a, 1.5));
const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048);
sun.shadow.camera.left = -18;
sun.shadow.camera.right = 18;
sun.shadow.camera.top = 18;
sun.shadow.camera.bottom = -18;
sun.shadow.camera.far = 80;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);
scene.children.forEach(node => { if (node instanceof THREE.Light) node.layers.enable(1); });
sun.shadow.camera.layers.enable(1);
const SUN_OFFSET = new THREE.Vector3(10, 22, 8);

// ───────────── 遊戲系統 ─────────────
// sim（邏輯）→ 事件 → presentation（特效/音效/HUD）；view 每幀讀取 sim 狀態來畫。
const time = new TimeCtl();
const loop = new FixedStep(SIM_DT);
const sfx = new Sfx();
const hud = new Hud(camera);
const menu = new Menu();
const fx = new Fx(scene);
void fx.prewarm(renderer, camera);
let shakeAmt = 0;
/** 鏡頭拉近：目前倍率、目標倍率、維持秒數 */
let zoom = 1;
let zoomTarget = 1;
let zoomHold = 0;
/** 玩家瞬間移動後，鏡頭直接跳過去 */
let snapCamera = false;

const world = new SimWorld((Math.random() * 2 ** 32) >>> 0);
const player = world.addPlayer('p1');
const lumi = world.lumiOf(player);

const halo=new THREE.Mesh(new THREE.TorusGeometry(.39,.035,8,40),new THREE.MeshBasicMaterial({color:0xffdb76}));
scene.add(halo);
halo.rotation.x=Math.PI/2;
const arena = buildArena(scene);
let trialView: TrialView | undefined;
let trialEffects: TrialEffects | undefined;
let harborView: HarborView | undefined;
let orbitView: OrbitView | undefined;
let dungeonView: DungeonView | undefined;
const explorationViews = new Map<Exploration, ForestView>();
let loadingMap = false;
const party = new PartyView(scene, world, fx, hud, () => player.id, (id) => lobby.nameOf(id) ?? '練習夥伴');
const appearance = new AppearanceEditor(() => party.appearance, text => hud.banner(text, 'info'));
const enemyViews = new Map<EnemySim, EnemyView>();
const projectileViews = new Map<ProjectileSim, ProjectileView>();
const whirlwindViews = new Map<WhirlwindSim, WhirlwindView>();
const zoneViews = new Map<FireZoneSim, ZoneView>();

/** 場上的 Boss；還沒出場或已經倒下時，用目前試煉的 Boss */
const bossInfo = () => BOSS_INFO[world.boss?.boss ?? (world.trial.active ? world.trial.kind : 'wind')];

attachPresentation({
  bus: world.bus,
  bossInfo,
  fx,
  hud,
  sfx,
  time,
  shake: (a) => {
    shakeAmt = Math.max(shakeAmt, a * T.shakeScale);
  },
  localId: () => player.id,
  weaponTier: (id) => {
    const p = world.players.find(actor => actor.id === id);
    return p?.state === 'link' || p?.state === 'skill' ? undefined : p?.forged?.tier;
  },
  singlePlayer: () => !coop(),
  cameraZoom: (scale, seconds) => {
    zoomTarget = scale;
    zoomHold = seconds;
  },
});

const input = new Input(renderer.domElement, () => sfx.unlock());
const practice = new PracticePanel(() => sfx.unlock());
const touch = mobile ? new TouchControls(input, world, renderer.domElement, () => sfx.unlock(), delta => playerZoom.scroll(delta)) : null;

/** 讓畫面物件與邏輯層的清單一致：新出現的建立、消失的釋放 */
function syncViews<S, V extends { dispose(): void }>(sims: readonly S[], views: Map<S, V>, create: (s: S) => V): void {
  for (const [s, v] of views) {
    if (sims.includes(s)) continue;
    v.dispose();
    views.delete(s);
  }
  for (const s of sims) if (!views.has(s)) views.set(s, create(s));
}

function createEnemyView(e: EnemySim): EnemyView {
  if (e instanceof BossSim) return new BossView(scene, e, world, hud);
  if (e instanceof MapBossSim) return createMapBossView(scene, e, world, hud);
  if (e instanceof MobSim) return new MobView(scene, e, world, hud);
  if (e instanceof DummySim) return new DummyView(scene, e, world, hud);
  throw new Error(`沒有對應的畫面：${e.kind}`);
}

// 先備妥場景再切換邏輯，避免載入期間角色在空白場地移動或試煉已開始計時。
async function loadTrial(kind?: TrialKind): Promise<void> {
  if (!trialEffects) {
    const { TrialEffects } = await import('./view/trialEffects');
    trialEffects ??= new TrialEffects(scene, world.trial);
  }
  // 連線前先備妥所有試煉，單人只載入選到的場景。
  const bosses: MapBossKind[] = kind === 'wind' ? [] : kind ? [kind] : ['dungeon', 'orbit', 'harbor'];
  await Promise.all(bosses.map(loadBossModel));
  if ((!kind || kind === 'wind') && !trialView) {
    const { TrialView } = await import('./view/trialView');
    trialView ??= new TrialView(scene, world.trial);
  }
  if ((!kind || kind === 'harbor') && !harborView) {
    const { HarborView } = await import('./view/harborView');
    harborView ??= new HarborView(scene, world.trial);
  }
  if ((!kind || kind === 'orbit') && !orbitView) {
    const { OrbitView } = await import('./view/orbitView');
    orbitView ??= new OrbitView(scene, world.trial);
  }
  if ((!kind || kind === 'dungeon') && !dungeonView) {
    const { DungeonView } = await import('./view/dungeonView');
    dungeonView ??= new DungeonView(scene, world.trial);
  }
}

async function enterMap(map: TrialKind | Exploration, level: Difficulty = 'normal'): Promise<void> {
  if (loadingMap || world.trial.active || world.forest.active) return;
  loadingMap = true;
  try {
    if (map !== 'forest' && map !== 'frost') {
      await loadTrial(map);
    } else if (!explorationViews.has(map)) {
      const { ForestView } = await import('./view/forestView');
      explorationViews.set(map, await ForestView.create(scene, world.forest, map));
    }
  } catch (err) {
    console.error(err);
    hud.banner('地圖載入失敗，請重新整理後再試', 'info');
    return;
  } finally {
    loadingMap = false;
  }
  if (map === 'forest' || map === 'frost') return startForest(map,level);
  if (map !== 'wind' && !lobby.session) {
    world.removePlayer(MATE_ID);
    gui?.hide();
  }
  world.trial.start(map);
}

// ───────────── 連線 ─────────────
const lobby = new Lobby(world, {
  blocked: () => {
    if (loadingMap) return '地圖載入中';
    if (world.forest.active) return '請先回到訓練場';
    return world.trial.active ? '請先離開試煉，再開房間或加入房間' : null;
  },
  loadTrial,
  prepare: () => {
    trainingDummy(world)?.practice('normal');
    world.removePlayer(MATE_ID);
  },
  changed: () => {
    // 雙方數值必須相同，連線中不能調整
    if (lobby.session) gui?.hide();
    else gui?.show();
    ticker.enable(lobby.session !== null);
    closePanels();
    time.reset();
  },
  notice: (text) => hud.banner(text, 'info'),
  startTrial: (kind) => void enterMap(kind),
});
const ticker = new BackgroundTicker(() => frame());

/** 正在和其他人一起玩（房間裡只有自己時不算） */
function coop(): boolean {
  return lobby.session?.playing ?? false;
}

function isGuest(): boolean {
  return world.role === 'guest';
}

/** 只有房主能決定的事 */
function hostOnly(): boolean {
  if (isGuest()) hud.banner('由房主決定', 'info');
  return isGuest();
}

/** 關閉選單與營地；營地關閉時可能會再打開選單，所以選單要關兩次 */
function closePanels(): void {
  touch?.close();
  appearance.close();
  menu.close();
  camp.close();
  menu.close();
}

window.addEventListener('beforeunload', (e) => {
  // 房主關掉分頁，房間就結束了
  if (coop() && !isGuest()) e.preventDefault();
});

/** 雜兵戰進行中就結束並回到木樁，否則從第一波開始 */
function toggleWaves(): void {
  if (world.trial.active || world.forest.active || hostOnly()) return;
  if (world.waves.active) {
    world.waves.stop();
    hud.banner('結束雜兵戰', 'info');
  } else {
    world.waves.start();
    hud.banner('雜兵戰', 'info');
  }
}

/** 訓練場上一次叫出的 Boss，避免連續兩次相同 */
let lastBoss: TrialKind | null = null;

async function toggleBoss(): Promise<void> {
  if (world.trial.active || world.forest.active || hostOnly()) return;
  if (world.boss) {
    world.startTraining();
    hud.banner('結束 Boss 戰', 'info');
    return;
  }
  const pool = TRIAL_KINDS.filter((k) => k !== lastBoss);
  const kind = pool[Math.floor(Math.random() * pool.length)];
  // 模型備妥才開打；載入期間沿用地圖載入的鎖定
  if (kind !== 'wind') {
    loadingMap = true;
    try {
      await loadBossModel(kind);
    } catch (err) {
      console.error(err);
      hud.banner('Boss 載入失敗，請再試一次', 'info');
      return;
    } finally {
      loadingMap = false;
    }
  }
  if (world.trial.active || world.forest.active || world.boss || isGuest()) return;
  lastBoss = kind;
  world.startBoss(kind);
}

// ───────────── 養成與存檔 ─────────────
const loaded = loadSave();
const profile = new Profile(loaded.data);
let saveFailed = false;

function save(): boolean {
  profile.data.lumi = lumi.formIndex;
  if (writeSave(profile.data)) return true;
  if (!saveFailed) {
    saveFailed = true;
    hud.banner('無法寫入存檔，進度不會保留', 'info');
  }
  return false;
}

/** 把目前的配置套到角色身上並存檔 */
function applyLoadout(): void {
  player.setLoadout(profile.loadout);
  lobby.session?.setLoadout(profile.loadout);
  save();
}

function refreshEquipment(){
  player.refreshEquipment(profile.loadout);
  lobby.session?.setLoadout(profile.loadout);
}
const camp = new Camp(profile, applyLoadout, refreshEquipment, loaded.status,
  () => !lobby.session && world.mode === 'training' && !world.waves.active && !world.boss);
world.bus.on('lumiForm', (e) => {
  if (e.owner === player.id) save();
});

let trialTreasure = '';
function collectKaronLoot(trial: boolean) {
  const { drops, relic } = bossLoot(profile.data.workshop, trial);
  const loot = drops.map(i => materials[i]).join('、');
  return loot + (relic ? '　' + itemName(relic) + (trial ? '<br>' + itemText(relic) : '') : '');
}
world.bus.on('trainingLoot', () => {
  const reward = collectKaronLoot(false);
  hud.banner(`${bossInfo().name} 擊破！${reward}`, 'link');
  save();
});
world.bus.on('trialBank', (e) => {
  trialTreasure = e.gears > 0 ? collectKaronLoot(true) : '';
  profile.addReward(e.dust, e.gears);
  save();
  if (e.gears === 0) hud.banner(`帶回星塵 ✦ ${e.dust}`, 'info');
});

// ───────────── 單人探索 ─────────────
function canExplore(): boolean {
  if (lobby.session || world.role !== 'solo') {
    hud.banner('探索限單機，請先離開房間', 'info');
    return false;
  }
  if (world.mode !== 'training' || world.waves.active || world.boss) {
    hud.banner('請先回到訓練場', 'info');
    return false;
  }
  return true;
}

function toggleForest(kind: Exploration): void {
  if (world.forest.active) {
    if (world.forest.kind === kind) {
      if (kind === 'frost') resetAll();
      else pauseForest();
    }
    return;
  }
  if (!canExplore()) return;
  if (kind === 'frost') return void enterMap(kind);
  const wins = profile.data.forestWins;
  const status = levels.map(level => difficulties[level] + '・' +
    (wins.includes(level+'/guardian') ? '已通關' : unlocked(wins,level) ? '未通關' : '未開放')).join('　');
  menu.show({
    title: MAPS.forest.name,
    body: `探索度　${forestExploration(profile.data.forest, profile.data.forestWins,profile.data.opened)}%<br>${status}<br><br>討伐達 19 點可到北方樹庭挑戰守護者。勝利開放下一難度。<br>每趟可復活 3 次，第四次倒下撤退。中央石碑能補滿生命與藥水一次。`,
    items: [
      ...levels.filter(level => unlocked(wins,level)).map(level => ({
        label:difficulties[level] + '・進入森林', run:() => { if (canExplore()) void enterMap(kind,level); },
      })),
      { label: '取消', run: () => {} },
    ],
    back: true,
  });
}

let promptDue = () => false;

function startForest(kind: Exploration, difficulty: Difficulty): void {
  let seed=Math.floor(Math.random()*2**32);
  function finishReward(ok:boolean){
    if(ok){
      refreshEquipment();
      seed=(seed+0x9e3779b9)>>>0;
    }
    return ok;
  }
  if (!canExplore() || !unlocked(profile.data.forestWins,difficulty)) return;
  world.removePlayer(MATE_ID);
  world.forest.start(profile.data[kind], kind, {
    fog:profile.data.fog,
    reveal:cells=>commitMap(profile.data,cells),
    eventReward:()=>{
      if(!commitMap(profile.data,'event')) return false;
      hud.banner('事件完成　經驗 +20　星塵 +10','info');
      return true;
    },
    opened:profile.data.opened,
    openChest:id=>{
      const ok=commitChest(profile.data,difficulty,id);
      if(ok) refreshEquipment();
      hud.banner(ok?'寶箱開啟・經驗 +40　星塵 +40　素材已入庫':'無法存檔，請重試','info');
      return ok;
    },
    difficulty, caveUnlocked:profile.data.caveUnlocked,
    commitMilestone:(level,result)=>finishReward(commitMilestone(profile.data,level,result,undefined,seed)),
    legacyShrinePending: profile.data.legacyShrinePending,
    commit: (map, id) => commitDiscovery(profile.data, map, id),
    commitKills:(count,wins,bonus)=>finishReward(commitKills(profile.data,count,undefined,wins,bonus,
      {level:difficulty,seed,id:profile.data.lootId})),
  });
  if (!world.forest.active) return;
  gui?.hide();
  promptDue = explorationPrompt(kind, profile.data);
  hud.banner(MAPS[kind].name, 'link');
}

function retryDiscovery(): void {
  const locked = loaded.status !== 'ok' && loaded.status !== 'new';
  menu.show({
    title: world.forest.savingResult ? '森林戰績或解封尚未保存' : world.forest.savingKills ? '擊殺經驗尚未保存' : '地標尚未保存',
    body: locked ? '存檔已受保護。請確認原檔或瀏覽器儲存權限後重新載入。'
      : '已保留上次存檔。請檢查瀏覽器儲存空間後重試。',
    items: [
      ...(locked ? [] : [{ label: '重試保存', run: () => world.forest.commitVisit() }]),
      { label: '放棄未保存進度並撤退', run: () => {
        cancelDiscovery(profile.data);
        resetAll();
      } },
    ],
  });
}

function pauseForest(complete = false): void {
  const legacy = world.forest.legacyRewardPending ? '<br>舊旅程獎勵尚未領取，走訪三處地標後再回祭壇。' : '';
  menu.show({
    title: complete ? world.forest.map.name + '・探索完成' : world.forest.map.name,
    body: complete ? (world.forest.kind === 'frost' ? '北島祭壇已甦醒' : '森林探索度已達 100%') + '，進度已保存。<br>要離開地圖，回到訓練場嗎？'
      : world.forest.kind === 'frost' ? '沿橋敲響三座風鈴，再到北島祭壇。探索進度會自動保存。'
      : `${difficulties[world.forest.difficulty]}　探索度 ${forestExploration(profile.data.forest, profile.data.forestWins,profile.data.opened)}%<br>本趟擊殺 ${world.forest.kills}　${progressText(profile.data.experience)}　可用技能點 ${profile.available}<br>藥水 ${world.forest.potions}／3　復活 ${world.forest.revives}／3　復活點 ${world.forest.checkpoint ? "中央石碑" : "南側入口"}<br>本趟祝福 ${world.forest.activeBlessings.join("、") || "無"}<br>本難度具名首勝 ${profile.data.forestWins.filter(id => id.startsWith(world.forest.difficulty + "/")).length}／7　寶箱 ${world.forest.opened.size}/5　星塵 ${profile.data.dust}、素材 ${profile.data.materials}${legacy}`,
    items: [{ label: '繼續探索', run: () => {} }, { label: '回到訓練場', run: resetAll }],
    back: true,
  });
}

// ───────────── 試煉 ─────────────
const RETRY = { label: '重試這一區', run: () => world.trial.retry() };
const restartTrial = () => world.trial.start(world.trial.kind);
const RESTART = { label: '從頭開始', run: restartTrial };
const LEAVE = { label: '離開試煉', run: () => resetAll() };

for (const kind of ['dungeon', 'orbit', 'harbor'] as const) {
  document.getElementById('enter-' + kind)!.onclick = () => {
    if (menu.open || camp.open || lobby.open || hostOnly()) return;
    sfx.unlock();
    void enterMap(kind);
  };
}

const LEAVE_ROOM = { label: '離開房間', run: () => lobby.session?.leave() };

function pauseTrial(): void {
  if (isGuest()) {
    menu.show({ title: '選單', body: '連線時遊戲不會暫停。重試與離開試煉由房主決定。', items: [{ label: '繼續', run: () => {} }, LEAVE_ROOM] });
    return;
  }
  if (coop()) {
    menu.show({
      title: '選單',
      body: '連線時遊戲不會暫停。重試會讓兩個人一起回到這一區的起點。',
      items: [{ label: '繼續', run: () => {} }, RETRY, RESTART, { label: '全隊離開試煉', run: () => resetAll() }],
    });
    return;
  }
  menu.show({
    title: trialName(world.trial.kind) + '・暫停',
    body: world.trial.kind === 'harbor'
      ? '沿棧橋前進。鹽灘東邊的岔路往南可補血。<br>登上赤帆號後往北，踩下金色絞盤並清空舊貨場，兩件事都完成才會放下西側吊橋。'
      : world.trial.kind === 'orbit'
      ? '任選西、北、東星台，擊敗守衛會開通相鄰星橋。橋上的綠色星泉各能回復一次。<br>點亮三台後，回中央星盤迎戰' + BOSS_INFO.orbit.name + '。重試會保留已亮的星台。'
      : world.trial.dungeon
      ? '每個岔口都通往北側的守衛廳。綠色十字是回復泉。<br>重試會回到最近的重生點，從頭開始會重新生成地宮。'
      : '重試會回到這一區的起點，時間不會重算。',
    items: [{ label: '繼續', run: () => {} }, RETRY, RESTART, LEAVE],
  });
}

function showResult(): void {
  const r = world.trial.result!;
  // 最佳成績只記單人，兩人通關比較快，不能放在一起比
  const record = !coop() && profile.record(r.time, r.stars.filter(Boolean).length, world.trial.kind);
  save();
  const news = [record ? '刷新最佳成績！' : '', CREST_IDS.some((c) => !profile.unlocked(c)) ? '齒輪核心可以在營地解鎖新的紋章' : ''].filter(Boolean);
  if (trialTreasure) news.push(bossInfo().name + ' 掉落　' + trialTreasure);
  const labels = ['通關', '沒有重試', `${formatTime(T.trial.parTime)} 內`];
  menu.show({
    title: trialName(world.trial.kind) + '通關！',
    body: `<div class="stars">${labels.map((l, i) => `<div class="star${r.stars[i] ? ' on' : ''}"><b>★</b>${l}</div>`).join('')}</div>
      <dl><dt>時間</dt><dd>${formatTime(r.time)}</dd><dt>重試次數</dt><dd>${r.retries}</dd>
      <dt>星塵（含星等獎勵 ${r.bonus}）</dt><dd>✦ ${r.dust}</dd><dt>卡隆的齒輪核心</dt><dd>× ${r.gears}</dd></dl>${news.map((n) => `<div class="news">${n}</div>`).join('')}`,
    items: isGuest() ? [{ label: '等房主決定下一步', run: () => {} }, { label: '到營地調整配置', run: () => camp.show(showResult) }, LEAVE_ROOM] : [
      { label: '到營地調整配置', run: () => camp.show(showResult) },
      { label: world.trial.dungeon ? '重新生成地宮' : '再挑戰一次', run: restartTrial },
      { label: '回到訓練場', run: () => resetAll() },
    ],
  });
}

function showFail(): void {
  if (isGuest()) {
    menu.show({
      title: '全員倒下了',
      body: '等房主決定重試或離開。可以先換一套配置。',
      items: [{ label: '等待房主', run: () => {} }, { label: '調整配置', run: () => camp.show(showFail) }, LEAVE_ROOM],
    });
    return;
  }
  menu.show({
    title: '倒下了',
    body: '從這一區的起點重來，HP 會回滿。也可以先換一套配置。',
    items: [RETRY, { label: '調整配置', run: () => camp.show(showFail) }, RESTART, LEAVE],
  });
}

world.bus.on('trialFail', showFail);
world.bus.on('trialClear', showResult);
world.bus.on('warp', () => {
  if (isGuest()) closePanels();
  fx.clear();
  time.reset();
  hud.resetCombo();
  snapCamera = true;
});

/** 目前的目標（右下角） */
function trialGoal(): string {
  const tr = world.trial;
  const left = world.enemies.filter((e) => e.alive).length;
  switch (tr.phase) {
    case 'fight':
      if (tr.activeLamps.length && !tr.lamps[0].fixed) return `同時點亮三座星燈 ${tr.litLamps} / 3`;
      return left > 0 ? `擊退敵人・剩餘 ${left}` : '敵人要來了';
    case 'boss':
      return `擊敗 ${bossInfo().name}`;
    case 'explore':
      if (world.players.some((p) => !p.alive)) return '先扶起隊友';
      const waitingHere = world.players.length > 1 && tr.insideRoom(player.pos);
      if (tr.winch !== null) {
        if (waitingHere) return '等隊友一起進來';
        if (tr.stage === 0) return '沿棧橋往東北方鹽灘';
        if (tr.stage === 1) {
          if (!tr.flowerReady(0) || player.pos.x > 5) return '循箭紋登上赤帆號';
          return player.pos.z > 24 ? '沿南灣補血，再往東登船' : '往東登船・綠箭指向補給';
        }
        if (tr.stage === 2) {
          if (player.pos.x > 37 || player.pos.z > -5) return '沿東岸往北繞過礁石';
          return tr.winch ? '往西南前往舊貨場' : '啟動北側絞盤、清空西南貨場';
        }
        if (!tr.winch) return '沿岔路往北，踩下金色絞盤';
        return player.pos.x > 12 ? '回舊貨場，從西側過橋' : '過吊橋前往燈塔岬';
      }
      if (tr.orbitMask !== null && !tr.gateOpen) {
        const mate = world.players.find(p => p !== player);
        const waiting = mate ? stationAt(mate.pos, tr.orbitMask) : -1;
        if (waiting >= 0 && (!waitingHere || isGuest())) return '到' + STATIONS[waiting].name + '台會合';
      }
      if (waitingHere) return '等隊友一起進來';
      if (tr.orbitMask !== null) {
        if (tr.gateOpen) return '回到中央星盤迎戰' + BOSS_INFO.orbit.name;
        const mask = tr.orbitMask;
        if (player.pos.z > 15) return '往北走，抵達中央星盤';
        if (!mask) return '任選一座金色星台';
        return '前往' + STATIONS.filter((_, i) => !lit(mask, i)).map(s => s.name).join(' 或 ');
      }
      if (tr.dungeon) {
        const { x, z } = player.pos;
        if (tr.stage === tr.bossStage) return z < tr.nextRoom.z + tr.nextRoom.r ? '走向大廳中央' : '向北進入 Boss 房';
        const { split, join, longSide } = tr.dungeon.forks[tr.stage];
        if (z < tr.nextRoom.z + tr.nextRoom.r) return '走向大廳中央';
        if (z < join.z + HALL_HALF) {
          if (Math.abs(x - join.x) < HALL_HALF) return '向北進入守衛廳';
          return x < join.x ? '向右前往匯流口' : '向左前往匯流口';
        }
        if (tr.flowerReady(tr.stage)) {
          if (inCircle(player.pos, tr.dungeon.springs[tr.stage], 2)) return player.hp === player.maxHp ? '回復泉・生命已滿' : '靠近泉水回復生命';
          if (z > split.z - HALL_HALF && Math.abs(x - split.x) < HALL_HALF) {
            return longSide === 0 ? '左側回復泉・右側近路' : '左側近路・右側回復泉';
          }
        }
        return '循金色箭紋前進';
      }
      if (tr.stage === STAGE.entrance) return '往前走，過橋';
      if (tr.stage === STAGE.boss) return '前往 Boss 門';
      return tr.stage === STAGE.lamps ? '前往星燈之間' : '踩風向機關，轉動浮橋往北走';
    case 'loot':
      return '收集獎勵';
    default:
      return '';
  }
}

/** 倒地與救援的提示 */
function updatePrompt(): void {
  if (loadingMap) return hud.setPrompt('載入中…');
  const mate = world.players.find((p) => p !== player);
  const playing = world.trial.active && world.trial.phase !== 'failed' && world.trial.phase !== 'result';
  if (!mate || !playing) return hud.setPrompt('');
  const done = (t: number) => Math.min(1, t / T.coop.rescueTime);
  const name = lobby.nameOf(mate.id) ?? '隊友';
  if (player.state === 'rescue') hud.setPrompt(`正在扶起 ${name}，受傷會中斷`, done(player.t));
  else if (player.state === 'down') {
    if (mate.state === 'rescue') hud.setPrompt(`${name} 正在扶起你`, done(mate.t));
    else hud.setPrompt(mate.alive ? `倒下了・等 ${name} 來扶起` : '全員倒下了');
  } else if (mate.state === 'down') {
    const key = mobile ? '「扶起」' : ' H ';
    hud.setPrompt(player.fallenMate ? `按住${key}救援 ${name}` : `${name} 倒下了，靠近後按住${key}救援`);
  } else hud.setPrompt('');
}

function resetAll(): void {
  if (world.forest.active || (world.trial.kind !== 'wind' && !lobby.session)) gui?.show();
  time.reset();
  loop.reset();
  fx.clear();
  hud.resetCombo();
  world.returnToTraining();
}

player.setLoadout(profile.loadout);
lumi.setForm(profile.data.lumi, true);
resetAll();
if (loaded.status === 'broken') hud.banner('存檔損毀，已停止寫入。請復原原檔後重新載入', 'info');
else if (loaded.status === 'unknown') hud.banner('存檔版本不相容，已保留原檔並停止寫入', 'info');
else if (loaded.status === 'migrationFailed') hud.banner('存檔轉換失敗，請檢查儲存空間後重新載入', 'info');
else if (loaded.status === 'unavailable') hud.banner('瀏覽器不允許存檔，進度不會保留', 'info');
else if (loaded.migratedFrom) hud.banner('已轉換至 Lv.' + profile.level + '・原三維能力請到裝備與技能樹查看', 'info');

// ───────────── 調整面板 ─────────────
const gui = import.meta.env.DEV && !mobile ? createTuningPanel() : null;

function createTuningPanel(): GUI {
  const gui = new GUI({ title: '手感調整' });
  gui.close();
  {
    const f = gui.addFolder('移動 / 閃避');
    f.add(T, 'moveSpeed', 2, 12, 0.1).name('移動速度');
    f.add(T, 'turnSpeed', 4, 40, 1).name('轉身速度');
    f.add(T, 'softLockRange', 0, 8, 0.1).name('軟鎖定距離');
    f.add(T, 'lungeAssist', 0, 4, 0.1).name('攻擊吸附距離');
    f.add(T.dodge, 'distance', 1, 8, 0.1).name('閃避距離');
    f.add(T.dodge, 'duration', 0.1, 0.6, 0.01).name('閃避時間');
    f.add(T.dodge, 'iframes', 0, 0.6, 0.01).name('無敵時間');
    f.add(T.dodge, 'perfectWindow', 0, 0.4, 0.01).name('完美閃避窗口');
    f.add(T.combo, 'bufferWindow', 0, 0.6, 0.01).name('輸入緩衝');
    f.add(T.combo, 'moveCancelAt', 0, 1, 0.05).name('後搖移動取消點');
    f.close();
  }
  {
    const f = gui.addFolder('打擊感');
    f.add(T, 'hitstopScale', 0, 3, 0.05).name('頓幀倍率');
    f.add(T, 'shakeScale', 0, 3, 0.05).name('震屏倍率');
    f.add(T.debug, 'timeScale', 0.1, 1.5, 0.05).name('全域時間');
    f.add(T.debug, 'showHitboxes').name('顯示判定範圍');
  }
  const addAttackFolder = (parent: GUI, spec: (typeof T.light)[number]) => {
    const f = parent.addFolder(spec.name);
    f.add(spec, 'startup', 0, 0.6, 0.01).name('前搖');
    f.add(spec, 'active', 0.01, 0.4, 0.01).name('判定時間');
    f.add(spec, 'recovery', 0, 1, 0.01).name('後搖');
    f.add(spec, 'damage', 0, 150, 1).name('傷害');
    f.add(spec, 'stagger', 0, 100, 1).name('破防值');
    f.add(spec, 'range', 0.5, 5, 0.1).name('範圍');
    if (spec.shape === 'sector') f.add(spec, 'arcDeg', 10, 360, 5).name('角度');
    f.add(spec, 'lunge', 0, 3, 0.05).name('前衝距離');
    f.add(spec, 'hitstop', 0, 0.3, 0.005).name('頓幀');
    f.add(spec, 'shake', 0, 1, 0.01).name('震屏');
    f.close();
  };
  {
    const f = gui.addFolder('普攻三段');
    T.light.forEach((s) => addAttackFolder(f, s));
    f.close();
  }
  {
    const f = gui.addFolder('蓄力重擊');
    f.add(T.heavy, 'chargeLv1', 0.1, 2, 0.05).name('Lv1 蓄力時間');
    f.add(T.heavy, 'chargeLv2', 0.2, 3, 0.05).name('Lv2 蓄力時間');
    f.add(T.heavy, 'moveSpeedMul', 0, 1, 0.05).name('蓄力移速倍率');
    T.heavy.levels.forEach((s) => addAttackFolder(f, s));
    f.close();
  }
  {
    const f = gui.addFolder('木樁 / 破防');
    f.add(T.dummy, 'attackEnabled').name('木樁會攻擊');
    f.add(T.dummy, 'attackInterval', 0.5, 8, 0.1).name('攻擊間隔');
    f.add(T.dummy, 'telegraph', 0.2, 2, 0.05).name('預警時間');
    f.add(T.dummy, 'attackRadius', 1, 6, 0.1).name('攻擊半徑');
    f.add(T.dummy, 'attackDamage', 0, 50, 1).name('攻擊傷害');
    f.add(T.stagger, 'max', 20, 300, 5).name('破防條上限');
    f.add(T.stagger, 'breakDuration', 1, 10, 0.5).name('星碎持續');
    f.add(T.stagger, 'breakDamageMul', 1, 3, 0.05).name('星碎傷害倍率');
    f.add(T.stagger, 'maxExtend', 0, 5, 0.1).name('星碎最多延長');
    f.add(T.stagger, 'decayDelay', 0, 6, 0.1).name('破防回復延遲');
    f.add(T.stagger, 'decayRate', 0, 60, 1).name('破防回復速度');
    f.close();
  }
  {
    const f = gui.addFolder('雜兵');
    f.add(T.mobs, 'maxAttackers', 1, 6, 1).name('同時出手上限');
    f.add(T.mobs, 'knockback', 0, 30, 0.5).name('擊退力度');
    f.add(T.mobs, 'stunTime', 0, 1.5, 0.05).name('受擊硬直');
    f.add(T.mobs, 'blockStun', 0, 5, 0.1).name('格擋暈眩');
    f.add(T.player, 'hurtInvuln', 0, 2, 0.05).name('玩家受傷後無敵');
    for (const kind of ['charger', 'shooter', 'brute'] as const) {
      const m = T.mobs[kind];
      const mf = f.addFolder(m.name);
      mf.add(m, 'maxHp', 10, 1000, 5).name('血量');
      mf.add(m.stagger, 'max', 10, 300, 5).name('破防條上限');
      mf.add(m, 'moveSpeed', 0, 8, 0.1).name('移動速度');
      mf.add(m, 'telegraph', 0.2, 2, 0.05).name('預警時間');
      mf.add(m, 'aimLock', 0, 1, 0.05).name('鎖定方向時間');
      mf.add(m, 'recovery', 0, 3, 0.05).name('攻擊後空檔');
      mf.add(m, 'cooldown', 0.5, 8, 0.1).name('攻擊間隔');
      mf.add(m, 'damage', 0, 60, 1).name('傷害');
      mf.add(m, 'attackRadius', 0.1, 5, 0.05).name('判定半徑');
      mf.add(m, 'knockbackTaken', 0, 2, 0.05).name('被擊退倍率');
      if (kind === 'charger') mf.add(m, 'dashDist', 1, 12, 0.5).name('衝撞距離');
      if (kind === 'shooter') mf.add(m, 'projectileSpeed', 2, 20, 0.5).name('孢子速度');
      mf.close();
    }
    f.close();
  }
  {
    const f = gui.addFolder('Boss 卡隆');
    const B = T.boss;
    f.add(B, 'maxHp', 200, 10000, 100).name('血量');
    f.add(B.stagger, 'max', 20, 400, 5).name('破防條上限');
    f.add(B.stagger, 'breakDuration', 1, 12, 0.5).name('星碎持續');
    f.add(B, 'phase2At', 0, 1, 0.05).name('二階段血量比例');
    f.add(B, 'turnSpeed', 0.5, 8, 0.1).name('轉身速度');
    f.add(B, 'moveSpeed', 0, 8, 0.1).name('移動速度');
    f.add(B, 'cooldown', 0, 5, 0.1).name('攻擊間隔');
    f.add(B, 'recovery', 0, 3, 0.05).name('攻擊後空檔');
    f.add(B, 'ventEvery', 1, 10, 1).name('幾次攻擊後核心外露');
    f.add(B, 'ventTime', 1, 10, 0.5).name('核心外露秒數');
    f.add(B, 'closedCoreMul', 0, 1, 0.05).name('核心半閉破防倍率');
    f.add(B, 'dizzyTime', 0, 8, 0.5).name('格擋衝撞暈眩');
    f.add(B.sweep, 'telegraph', 0.3, 2, 0.05).name('掃擊預警');
    f.add(B.sweep, 'damage', 0, 80, 1).name('掃擊傷害');
    f.add(B.charge, 'telegraph', 0.3, 2, 0.05).name('衝撞預警');
    f.add(B.charge, 'damage', 0, 80, 1).name('衝撞傷害');
    f.add(B.quake, 'telegraph', 0.3, 2, 0.05).name('震地預警');
    f.add(B.quake, 'damage', 0, 80, 1).name('震地傷害');
    f.add(B.gale, 'count', 1, 8, 1).name('旋風數量');
    f.add(B.gale, 'speed', 0.5, 8, 0.1).name('旋風速度');
    f.add(B.gale, 'damage', 0, 50, 1).name('旋風傷害');
    f.close();
  }
  {
    const f = gui.addFolder('試煉');
    f.add(T.trial, 'lampBurn', 3, 40, 1).name('星燈持續秒數');
    f.add(T.trial, 'turnTime', 0.3, 3, 0.1).name('浮橋轉動時間');
    f.add(T.trial, 'flowerHeal', 0, 100, 5).name('風鈴花回復量');
    f.add(T.trial, 'parTime', 60, 900, 10).name('第三顆星秒數');
    f.close();
  }
  {
    const f = gui.addFolder('武器倍率');
    for (const w of T.weapons) {
      const wf = f.addFolder(w.name);
      wf.add(w, 'speed', 0.3, 3, 0.05).name('攻速');
      wf.add(w, 'damage', 0.1, 3, 0.05).name('傷害');
      wf.add(w, 'stagger', 0, 3, 0.05).name('破防');
      wf.add(w, 'range', 0.3, 2, 0.05).name('範圍');
      wf.add(w, 'arc', 0.3, 2, 0.05).name('角度');
      wf.add(w, 'lunge', 0, 3, 0.05).name('前衝');
      wf.add(w, 'hitstop', 0, 3, 0.05).name('頓幀');
      wf.add(w, 'shake', 0, 3, 0.05).name('震屏');
      wf.add(w, 'charge', 0.3, 3, 0.05).name('蓄力時間');
      wf.add(w, 'breakBonus', 1, 3, 0.05).name('星碎追加傷害');
      wf.add(w, 'breakExtend', 0, 0.5, 0.01).name('命中延長星碎');
      wf.close();
    }
  }
  {
    const f = gui.addFolder('露米');
    const sel = { form: lumi.formIndex };
    f.add(sel, 'form', { 盾之型: 0, 癒之型: 1, 鋒之型: 2 }).name('型態（無冷卻）').onChange((i: number) => lumi.setForm(i, true));
    f.add(T.lumi, 'switchCooldown', 0, 20, 0.5).name('切換冷卻');
    f.add(T.lumi.shield, 'reduction', 0, 0.9, 0.05).name('盾：減傷比例');
    f.add(T.lumi.shield, 'blockRecharge', 1, 30, 0.5).name('盾：格擋充能');
    f.add(T.lumi.heal, 'interval', 0.5, 6, 0.1).name('癒：回復間隔');
    f.add(T.lumi.heal, 'amount', 1, 30, 1).name('癒：回復量');
    f.add(T.lumi.blade, 'interval', 0.3, 4, 0.1).name('鋒：追擊間隔');
    f.add(T.lumi.blade, 'damage', 0, 30, 1).name('鋒：傷害');
    f.add(T.lumi.blade, 'stagger', 0, 30, 1).name('鋒：破防值');
    f.add(T.lumi.blade, 'range', 2, 15, 0.5).name('鋒：索敵範圍');
    f.add(T.player, 'combatWindow', 1, 15, 0.5).name('戰鬥中判定秒數');
    f.close();
  }
  {
    const f = gui.addFolder('聯攜技');
    f.add(T.link, 'cost', 0, 100, 5).name('消耗共鳴');
    f.add(T.link, 'resonancePerDamage', 0, 2, 0.05).name('每點傷害累積共鳴');
    f.add(T.link, 'resonancePerLumiHit', 0, 10, 0.5).name('露米追擊累積共鳴');
    f.add(T.link, 'range', 2, 12, 0.5).name('發動範圍');
    for (const [key, label] of [['shield', '盾・風壁破城'], ['heal', '癒・花嵐迴斬'], ['blade', '鋒・星狐天墜']] as const) {
      const m = T.link.moves[key];
      const mf = f.addFolder(label);
      m.hits.forEach((h, i) => mf.add(h, 'damage', 0, 300, 1).name(h.final ? '最後一擊傷害' : `第 ${i + 1} 段傷害`));
      if (m.heal > 0) mf.add(m, 'heal', 0, 100, 1).name('回復量');
      mf.close();
    }
    f.close();
  }
  {
    const f = gui.addFolder('音效');
    f.add(T.audio, 'enabled').name('開啟');
    f.add(T.audio, 'volume', 0, 1, 0.05).name('音量');
    f.close();
  }
  {
    const f = gui.addFolder('養成');
    for (const id of CREST_IDS) {
      const c = T.crests[id];
      const cf = f.addFolder(`紋章・${c.name}`);
      cf.add(c, 'cooldown', 0, 30, 0.5).name('冷卻');
      if (c.cost > 0) cf.add(c, 'cost', 0, 100, 5).name('消耗共鳴');
      c.hits.forEach((h, i) => cf.add(h, 'damage', 0, 200, 1).name(c.hits.length > 1 ? `第 ${i + 1} 下傷害` : '傷害'));
      cf.close();
    }
    const e = T.enchants;
    f.add(e.fire, 'life', 1, 12, 0.5).name('火：燃燒秒數');
    f.add(e.ice, 'time', 1, 12, 0.5).name('冰：緩速秒數');
    f.add(e.ice, 'slow', 0.1, 1, 0.05).name('冰：動作速度倍率');
    f.add(e.thunder, 'damage', 0, 200, 1).name('雷：落雷傷害');
    f.add(e.thunder, 'window', 1, 15, 0.5).name('雷：蓄電秒數');
    const test = {
      unlock: () => {
        profile.data.crests = [...CREST_IDS];
        save();
        hud.banner('已解鎖全部紋章', 'info');
      },
      wipe: () => {
        if (world.trial.active || menu.open || camp.open) return;
        menu.show({
          title: '清除存檔？',
          body: '星塵、紋章、三組配置、探索進度和最佳成績都會消失，無法復原。',
          items: [
            { label: '取消', run: () => {} },
            { label: '清除', run: () => {
              Object.assign(profile.data, newSave());
              applyLoadout();
            } },
          ],
        });
      },
    };
    f.add(test, 'unlock').name('解鎖全部紋章（測試用）');
    f.add(test, 'wipe').name('清除存檔');
    f.close();
  }
  const actions = {
    startTrial: () => void enterMap('wind'),
    addDummy: () => {
      const a = Math.random() * Math.PI * 2;
      world.addDummy(Math.cos(a) * 5, Math.sin(a) * 5, false);
    },
    removeExtras: () => {
      if (world.trial.active) return;
      for (const e of world.enemies.slice(1)) world.removeEnemy(e);
    },
    toggleWaves,
    toggleBoss,
    reset: () => {
      closePanels();
      resetAll();
    },
    toggleMate: () => {
      if (world.trial.active || lobby.session) return;
      if (world.players.some((p) => p.id === MATE_ID)) return world.removePlayer(MATE_ID);
      const mate = world.addPlayer(MATE_ID);
      mate.setLoadout(profile.loadout);
      mate.reset(player.pos.x + 1.5, player.pos.z);
    },
    fillResonance: () => {
      player.resonance = player.stats.maxResonance;
    },
    resetTuning: () => {
      assignDeep(T, DEFAULTS);
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
    },
    exportTuning: () => {
      const json = JSON.stringify(T, null, 2);
      void navigator.clipboard?.writeText(json).then(
        () => hud.banner('數值已複製到剪貼簿', 'info'),
        () => console.log(json),
      );
    },
  };
  gui.add(actions, 'startTrial').name('進入試煉（G）');
  gui.add(actions, 'toggleWaves').name('雜兵戰 開始／結束（T）');
  gui.add(actions, 'toggleBoss').name('Boss 戰 開始／結束（B）');
  for (const kind of ['charger', 'shooter', 'brute'] as MobKind[]) {
    const spawn = () => {
      const a = Math.random() * Math.PI * 2;
      world.addMobAwayFromPlayers(kind, Math.cos(a), Math.sin(a));
    };
    gui.add({ spawn }, 'spawn').name(`＋ ${T.mobs[kind].name}`);
  }
  gui.add(actions, 'addDummy').name('＋ 新增木樁（不攻擊）');
  gui.add(actions, 'removeExtras').name('移除額外敵人');
  gui.add(actions, 'toggleMate').name('練習夥伴 加入／離開（測試用）');
  gui.add(actions, 'fillResonance').name('共鳴補滿（測試用）');
  gui.add(actions, 'reset').name('重置場地（R）');
  gui.add(actions, 'resetTuning').name('數值還原預設');
  gui.add(actions, 'exportTuning').name('匯出數值 JSON');
  return gui;
}

function lumiStatus(): string {
  const cd = lumi.switchCd > 0 ? `切換冷卻 ${lumi.switchCd.toFixed(1)}s` : '可切換';
  switch (lumi.form.id) {
    case 'shield':
      return `${lumi.blockReady ? '格擋就緒' : `格擋充能 ${lumi.blockT.toFixed(1)}s`} · ${cd}`;
    case 'heal':
      return `每 ${T.lumi.heal.interval}s 回復 ${T.lumi.heal.amount} · ${cd}`;
    case 'blade':
      return `${player.inCombat ? '追擊中' : '待命（戰鬥中才出手）'} · ${cd}`;
  }
}

// ───────────── 主迴圈 ─────────────
let lastT = performance.now();
const camTarget = new THREE.Vector3().copy(player.pos);
const lookAt = new THREE.Vector3();
const debugEl = document.getElementById('debug-toggle') as HTMLInputElement | null;
const inputs = (id: string): PlayerInput => (id === player.id ? localInput : id === MATE_ID ? mateInput(world, id) : NO_INPUT);
let localInput: PlayerInput = NO_INPUT;

function loopFrame(): void {
  requestAnimationFrame(loopFrame);
  frame();
}

function panelOpen(): boolean {
  return appearance.open || menu.open || camp.open || lobby.open || loadingMap;
}

const forestLevel = document.getElementById('forest-level')!;
let shownLevel = profile.level;
const measureForest=new URLSearchParams(location.search).has('forestPerf');
let frames:number[]=[], peakEnemies=0, peakCalls=0, peakTriangles=0;
function sampleForest(ms:number){
  if(world.forest.active && world.forest.kind==='forest'){
    if(!panelOpen()&&!document.hidden && frames.length<60000) frames.push(ms);
    peakEnemies=Math.max(peakEnemies,world.enemies.length);
    peakCalls=Math.max(peakCalls,renderer.info.render.calls);
    peakTriangles=Math.max(peakTriangles,renderer.info.render.triangles);
  } else if(frames.length){
    frames.sort((a,b)=>a-b);
    console.info('蕨光之森效能',JSON.stringify({frames:frames.length,medianMs:frames[frames.length>>1],
      p95Ms:frames[Math.floor(frames.length*.95)],peakEnemies,peakCalls,peakTriangles,
      ...renderer.info.memory,heap:(performance as Performance & {memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize,
      fields:world.forest.fields.length,remaining:world.enemies.length}));
    frames=[]; peakEnemies=peakCalls=peakTriangles=0;
  }
}
function frame(): void {
  const now = performance.now();
  const frameMs=now-lastT;
  const realDt = Math.min((now - lastT) / 1000, 0.1);
  lastT = now;

  input.poll();
  if (input.consumeAppearance() && !menu.open && !lobby.open && !loadingMap && !touch?.open) appearance.show();
  // 選單開著時，邏輯暫停，按鍵只操作選單。連線時不能暫停，只是角色不動
  const paused = panelOpen() || !!touch?.open;
  if (appearance.open) {
    if (input.sampleMenu().back) appearance.close();
  } else if (camp.open) camp.update(input.sampleMenu(), document.hidden ? 0 : realDt);
  else if (menu.open) menu.update(realDt, input.sampleMenu());
  const potion = world.mode === 'forest' && input.consumePotion();
  if (input.consumeCamp() && !paused) {
    if (world.forest.active) hud.banner('請回訓練場調整配置', 'info');
    else if (world.trial.active) hud.banner('試煉中不能調整配置', 'info');
    else {
      input.sampleMenu(); // 清掉開啟用的 Tab，避免下一幀被當成「返回」
      camp.show();
    }
  }
  if (input.consumeLobby() && !paused && !world.forest.active) lobby.show();
  const exploration = input.consumeForest();
  if (exploration && !paused && !camp.open && !lobby.open) toggleForest(exploration);
  const wheel = input.consumeWheel();
  if (!paused) playerZoom.scroll(wheel);
  if (world.mode === 'forest' && input.consumeInteraction() && !paused && !panelOpen()) world.forest.interact();
  const trialKey = input.consumeTrial();
  if (trialKey && !paused && !lobby.open && !loadingMap) {
    const ph = world.trial.phase;
    if (world.forest.active) pauseForest();
    else if (ph === 'off') {
      if (trialKey !== 'pause' && !hostOnly()) void enterMap(trialKey);
    } else if (isGuest() || ph === 'explore' || ph === 'fight' || ph === 'boss') pauseTrial();
  }
  // 試煉中按 R 只開暫停選單，避免誤觸丟掉進度
  if (input.consumeReset() && !paused && !menu.open && !loadingMap) {
    if (world.forest.active) pauseForest();
    else if (!world.trial.active) {
      if (!hostOnly()) resetAll();
    } else if (world.trial.phase !== 'loot' && world.trial.phase !== 'down') pauseTrial();
  }
  if (input.consumeWaves() && !paused && !loadingMap) toggleWaves();
  if (input.consumeBoss() && !paused && !loadingMap) void toggleBoss();

  // 邏輯：固定 60Hz；子彈時間透過縮短餵進去的時間達成
  const session = lobby.session;
  const covered = paused || panelOpen();
  if (potion && !covered && !loadingMap) world.forest.drink();
  const frozen = covered && !coop();
  if (covered) input.sampleMenu(); // 丟掉選單開著時的按鍵
  // 房間裡只有自己而且暫停時，仍要推進連線（等待回應的倒數等）
  const simDt = frozen && !session ? 0 : time.scale(realDt);
  const inForest = world.mode === 'forest';
  const step = loop.advance(simDt, (dt) => {
    session?.beforeStep(dt);
    if (frozen && !coop()) return;
    localInput = covered ? NO_INPUT : input.sample();
    world.step(dt, inputs);
    session?.afterStep();
  });
  forestLevel.hidden = world.mode !== 'forest';
  if (world.mode === 'forest') {
    const label = progressText(profile.data.experience) + '　可用技能點 ' + profile.available;
    if (forestLevel.textContent !== label) forestLevel.textContent = label;
  }
  if (profile.level !== shownLevel) {
    if (profile.level > shownLevel) hud.banner('升至 Lv.' + profile.level + '・技能點 ＋' + (profile.level - shownLevel), 'link');
    shownLevel = profile.level;
    player.loadout.level = shownLevel;
  }
  if (inForest && !world.forest.active) {
    gui?.show();
    time.reset();
    fx.clear();
    hud.resetCombo();
    hud.banner('復活次數用盡，已回到訓練場', 'info');
  }
  if (world.forest.saveBlocked && !menu.open) retryDiscovery();
  if (world.forest.active && !world.forest.saveBlocked && !world.forest.battle &&
      player.alive && !panelOpen() && !touch?.open && promptDue()) pauseForest(true);
  // 只推進連線而世界停住時，畫面固定在最後的位置
  const alpha = frozen && session ? 1 : step;
  // 這一步可能剛觸發結算。訓練場的觸控選單開著時仍要能選木樁招式。
  const blocked = panelOpen();
  touch?.update(blocked, !!player.fallenMate || player.state === 'rescue');
  practice.update(blocked || session ? undefined : trainingDummy(world));
  updatePrompt();
  lobby.update();

  // 畫面：每幀插值
  party.update(alpha, simDt);
  if (!document.hidden) appearance.update(realDt);
  syncViews(world.enemies, enemyViews, createEnemyView);
  halo.visible=profile.data.halo && player.alive;
  halo.position.set(player.pos.x,2.55,player.pos.z);
  syncViews(world.projectiles, projectileViews, (p) => new ProjectileView(scene, p));
  syncViews(world.hazards, whirlwindViews, (h) => new WhirlwindView(scene, h));
  syncViews(world.zones, zoneViews, (z) => new ZoneView(scene, z));
  for (const v of whirlwindViews.values()) v.update(alpha, simDt);
  for (const v of enemyViews.values()) v.update(alpha, simDt);
  for (const v of projectileViews.values()) v.update(alpha, simDt);
  fx.update(simDt);
  arena.group.visible = !world.trial.active && !world.forest.active;
  for (const view of explorationViews.values()) view.update(party.drawPos(player.id), simDt);
  if (arena.group.visible) arena.update(simDt);
  trialView?.update(alpha, simDt);
  trialEffects?.update(alpha, simDt);
  const teammate = world.players.find(p => p.remote)?.pos;
  dungeonView?.update(party.drawPos(player.id), teammate, simDt);
  harborView?.update(party.drawPos(player.id), teammate, simDt);
  orbitView?.update(party.drawPos(player.id), teammate, simDt);

  // 鏡頭跟隨 + 震屏（震屏用真實時間衰減）
  const tr = world.trial;
  lookAt.copy(snapCamera ? player.pos : party.drawPos(player.id));
  if (zoomHold > 0) zoomHold -= realDt;
  else if (tr.kind !== 'wind') {
    zoomTarget = tr.phase === 'explore' ? 1.4 : 1.25;
    if (tr.phase === 'boss' && world.boss) {
      // 地宮的王房較深。遠距離時讓鏡頭取景涵蓋兩人，走近後再貼回玩家。
      const gap = lookAt.distanceTo(world.boss.pos);
      lookAt.lerp(world.boss.pos, Math.min(0.43, 9 / Math.max(1, gap)));
      zoomTarget += THREE.MathUtils.clamp((gap - 6) * 0.046, 0, 0.68);
    } else if (tr.phase === 'fight' && tr.lock) {
      lookAt.x += (tr.lock.x - lookAt.x) * 0.25;
      lookAt.z += (tr.lock.z - lookAt.z) * 0.25;
    }
  } else {
    // Boss 戰鏡頭拉遠，看得到整個預警範圍；浮橋附近拉更遠，看得到橋通往哪裡
    const nearHub = tr.phase === 'explore' && tr.stage === STAGE.wind && Math.hypot(player.pos.x - HUB.x, player.pos.z - HUB.z) < 18;
    zoomTarget = nearHub ? 1.5 : world.forest.active ? 1.3 : world.boss ? 1.2 : 1;
  }
  camTarget.lerp(lookAt, snapCamera ? 1 : 1 - Math.exp(-7 * realDt));
  snapCamera = false;
  zoom += (zoomTarget - zoom) * (1 - Math.exp(-(zoomTarget < zoom ? 10 : 4) * realDt));
  playerZoom.update(realDt);
  camera.position.copy(camTarget).addScaledVector(CAM_OFFSET, zoom * playerZoom.value);
  lookAt.copy(camTarget).y += 0.8;
  camera.lookAt(lookAt);
  if (shakeAmt > 0.001) {
    camera.position.x += (Math.random() - 0.5) * shakeAmt;
    camera.position.y += (Math.random() - 0.5) * shakeAmt * 0.6;
    camera.position.z += (Math.random() - 0.5) * shakeAmt * 0.4;
    shakeAmt *= Math.exp(-12 * realDt);
  }
  sun.position.copy(camTarget).add(SUN_OFFSET);
  sun.target.position.copy(camTarget);

  hud.setBlade(player.blade);
  const spare = weaponFor(player.loadout.hands[player.hand ? 0 : 1]).name;
  hud.setWeapon(player.weapon.name, player.weapon.tag, player.swapCd > 0 ? `${spare}・${player.swapCd.toFixed(1)}s` : mobile ? spare : `Q 換${spare}`);
  hud.setPlayer(player.hp, player.maxHp, player.resonance, player.stats.maxResonance);
  const en = player.loadout.enchant;
  hud.setSkills(
    player.crests.map((id) => {
      if (!id) return { icon: '—', name: '未裝備', cd: 0, ratio: 0, usable: false };
      const cd = player.crest.cooldown(id);
      return { icon: CREST_ICON[id], name: T.crests[id].name, cd, ratio: cd / Math.max(0.01, player.crest.cooldownMax(id)), usable: player.resonance >= T.crests[id].cost };
    }),
    en ? { icon: ENCHANT_ICON[en], name: ENCHANT_NAME[en], id: en, chargeLeft: player.thunderT } : null,
  );
  const w = world.waves;
  hud.setWave(w.active ? (w.phase === 'fight' ? `第 ${w.index + 1} / ${w.total} 波・剩餘 ${w.remaining}` : w.phase === 'rest' ? `第 ${w.index + 1} / ${w.total} 波 準備中` : '雜兵戰完成') : '');
  hud.setTrial(tr.active && tr.phase !== 'result' ? {
    goal: trialGoal(), time: tr.time, dust: tr.dust, kind: tr.kind, stage: tr.stage, exploring: tr.phase === 'explore',
  } : null);
  const b = world.boss;
  hud.setBoss(b ? { name: bossInfo().name, hint: b.coreOpen ? bossInfo().openHint : bossInfo().hint, hp: b.hp / b.maxHp, stagger: b.stagger.ratio, broken: b.broken, coreOpen: b.coreOpen } : null);
  hud.setLumi(lumi.formIndex, lumi.switchCd / Math.max(0.01, lumi.switchMax), lumiStatus());
  if (debugEl?.checked) hud.setDebugState(`state: ${player.state}  hitstop: ${player.hitstop.toFixed(3)}${time.inSlowmo ? '  [slowmo]' : ''}`);
  else hud.setDebugState('');
  hud.update(realDt);

  if (!document.hidden) {
    if (world.forest.active) renderExploration(renderer, scene, camera);
    else renderer.render(scene, camera);
  }
  if(measureForest) sampleForest(frameMs);
}
loopFrame();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = cameraFov();
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 開發模式除錯用：在主控台可存取 __game
if (import.meta.env.DEV) {
  (window as unknown as { __game: unknown }).__game = { world, player, lumi, input, T, time, profile, camp, menu, lobby };
}

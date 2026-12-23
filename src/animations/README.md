# 替換緹婭的人形動畫

將一個動作檔放在這個目錄，重新整理開發頁面即可測試。正式版需要重新建置。

| 檔名（大小寫需相符） | 用途 |
|---|---|
| `Idle.fbx` 或 `Idle.glb` | 待機 |
| `Walk.fbx` 或 `Walk.glb` | 蓄力移動 |
| `Run.fbx` 或 `Run.glb` | 一般移動 |

目前 `public/models/tia.glb` 的 `Run` 已使用 [Three.js 骨架動畫範例](https://threejs.org/examples/webgl_animation_skinning_blending.html) 中 Mixamo 的跑步動作。從 `Soldier.glb` 取出 `Run` 後轉到緹婭骨架，調整右手持劍姿勢與腳掌落地高度，保留緹婭的狐耳與尾巴動畫。內建跑步以 1.55 倍速配合移速。

若要試用其他跑姿，將 FBX 動作檔命名為 `Run.fbx`，放在這裡，進入遊戲按住 WASD。移走該檔即可恢復內建的 Mixamo 跑姿。

- 建議使用單一角色、單段循環、原地播放（In Place）的動畫。FBX 可用 Without Skin，需保留骨架。GLB 需包含帶骨架的模型。若同時存在兩種格式，優先讀 FBX。多段動畫先找同名片段，其次取第一段。
- 支援 Mixamo 與緹婭的骨骼命名。來源需以 Y 軸向上、面朝 +Z 載入，骨架初始姿勢應為中立站姿（例如 T pose）。若在 Blender 轉檔，請確認匯出後的預設骨架沒有停在跑步中的某一幀，否則可能造成身體高度和肢體角度偏移。
- 遊戲負責角色移動。外部動作以原速播放，只套用人形關節旋轉與按腿長縮放的骨盆起伏。狐耳、尾巴沿用內建動畫，武器仍跟隨右手。沒有自動鎖腳或雙手握劍校正。
- 缺檔時使用內建動作。檔案無法解析或缺少必要關節時，瀏覽器主控台會顯示原因，其他動作仍可使用。

新增骨骼命名對應可修改 [humanoid.ts](../render/humanoid.ts)。動作選擇與載入在 [playerMotion.ts](../view/playerMotion.ts)。

## 內建揮砍與翻滾

下列動作取自 [Mixamo 動畫資料集](https://huggingface.co/datasets/Linzhan/Mixamo-Animations-Characters)，已轉到緹婭的骨架並存入 `public/models/tia.glb`。來源片段以 30 fps 計，幀號從 0 開始。

| 遊戲操作 | 內建片段 | 來源動作 | 取用幀 |
|---|---|---|---|
| 正手揮砍 | `SlashRight` | Sword And Shield Slash 2 | 0–30 |
| 反手揮砍 | `SlashLeft` | Sword And Shield Slash 2 | 28–46 |
| 下劈與前刺 | `SlashDown` | Sword And Shield Slash 5 | 0–39 |
| 閃避 | `Roll` | Sprinting Forward Roll | 1–34 |

[weaponMotion.ts](../view/weaponMotion.ts) 設定各武器的三段普攻和重擊，包含骨架片段、起手角度、命中角度、收刀角度與刀光。[combatMotion.ts](../view/combatMotion.ts) 依攻速取樣，使右手揮到身前的幀對齊首次判定。長劍突刺取下劈動作中手臂伸直的一段，收招時反向取樣。

短匕的 `DaggerStab` 由 [daggerStab.ts](../view/daggerStab.ts) 在載入時建立。保留 `SlashDown` 第 16–18 幀的踏步，重排右臂關節，讓短匕從腰側刺出再沿原路抽回。[weaponAccent.ts](../view/weaponAccent.ts) 將刺擊光痕掛在握點，沿刀尖方向延伸。前滾翻期間暫時收起武器。角色位移、傷害與無敵時間仍由遊戲邏輯決定。

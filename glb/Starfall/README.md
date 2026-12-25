# 狐星旅裝

在瀏覽器開啟 **Preview.html**，可離線操作。用右側按鈕開關五個部位，選擇動作、暫停或重設相機。拖曳旋轉，滾輪縮放，按住右鍵拖曳平移。

## 檔案

| 模型 | 掛點 | 用途 |
| --- | --- | --- |
| Tia-Starfall.glb | 緹婭原骨架 | 穿戴示範，保留八組動畫 |
| Starfall-Sword.glb | RightHand | 星落長劍，握點在原點，沿 +Z 至 1.485 公尺 |
| Fox-Pin.glb | Chest | 狐面胸針 |
| Ear-Cuff.glb | LeftEar、RightEar | 曙光耳環 |
| Dawn-Vambrace.glb | LeftLowerArm、RightLowerArm | 晨星護腕 |
| Dawn-Greave.glb | LeftLowerLeg、RightLowerLeg | 流光靴甲 |

整套由 5 個網格組成。左右配件共用幾何資料，穿戴後共 8 個掛件，合計 4,286 個三角面。裝備配色存放在 COLOR_0 頂點屬性。

## 調整與重建

在專案根目錄執行 `node glb/Starfall/build.mjs`。需安裝 Bob 1.3、Node.js 與專案依賴。腳本讀取 public/models/tia.glb，重新輸出本資料夾的 GLB 及 Preview.html。

- starfall.pipe 使用毫米、Z 朝上。以 s、p、e、w、b 作為劍、胸針、耳環、護腕、靴甲的前綴。
- build.mjs 轉為公尺並合併每件裝備的色塊。mount 的位置與旋轉使用緹婭綁定姿勢的世界座標與弧度，再轉成骨骼的局部座標。
- layout.html 與 viewer.mjs 控制離線預覽。預覽使用 Three.js 原生 GLTFLoader。

## 遊戲整合注意事項

此版只供試穿，沒有更動戰鬥或正式角色。裝備是剛性掛件，快速動作可能穿過衣物或地面。正式遊戲已另行控制武器，整合時請將獨立長劍交給武器支點，避免同時顯示兩把劍。保留頂點顏色，或在換成卡通材質時為帶 COLOR_0 的網格啟用 vertexColors。

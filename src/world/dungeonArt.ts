import * as THREE from 'three';
import { rng } from './scenery';

// 貼圖只在首次載入地宮時繪製，重新生成路線不需要重畫。
type Paint = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

function texture(size: number, draw: (c: Paint) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function shape(c: Paint, color: string, ...points: number[]) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fill();
}

/** 略微缺角的石磚。深色勾縫、向光面的窄亮邊和不規則石紋。 */
function masonry(rows: number, columns: number, wall: boolean) {
  return texture(512, c => {
    const rand = rng(wall ? 85 : 38);
    const w = 512 / columns, h = 512 / rows;
    c.fillStyle = '#283046';
    c.fillRect(0, 0, 512, 512);
    for (let r = 0; r < rows; r++) {
      const offset = wall && r % 2 ? -0.5 : 0;
      for (let i = offset; i < columns; i++) {
        c.save();
        c.translate(i * w, r * h);
        const chip = () => 3 + 14 * rand() ** 3;
        const a = chip(), b = chip(), d = chip(), e = chip();
        const fill = c.createLinearGradient(0, 0, w * 0.3, h);
        const light = 45 + rand() * 8;
        fill.addColorStop(0, `hsl(213, 18%, ${light + 3}%)`);
        fill.addColorStop(1, `hsl(222, 20%, ${light - 4}%)`);
        c.beginPath();
        c.moveTo(a, 1); c.lineTo(w - b, 1); c.lineTo(w - 1, b);
        c.lineTo(w - 1, h - d); c.lineTo(w - d, h - 1);
        c.lineTo(e, h - 1); c.lineTo(1, h - e); c.lineTo(1, a);
        c.closePath();
        c.clip();
        c.fillStyle = fill;
        c.fillRect(0, 0, w, h);
        for (let j = 0; j < 36; j++) {
          const x = rand() * w, y = rand() * h, s = rand() ** 4 * 50 + 2;
          shape(c, j % 2 ? '#ebffff0c' : '#1623440d', x, y, x + s, y - 0.35 * s, x + s * 0.8, y + 0.4 * s, x - s * 0.2, y + 0.55 * s);
        }
        shape(c, '#ccdff54f', 0, 0, w, 0, w - b - 2, 4, a + 3, 5, 4, a + 3, 2, h, 0, h);
        shape(c, '#17254377', w, 0, w, h, 0, h, e + 1, h - 5, w - d - 2, h - 4, w - 4, h - d);
        if (rand() < 0.34) {
          shape(c, '#16274083', w - b, 0, w * 0.72, 23, w * 0.74, 30, w * 0.58, 44, w * 0.77, 31, w * 0.75, 24, w, 0);
        }
        c.restore();
      }
    }
  });
}

export const flagstones = masonry(4, 4, false);
flagstones.anisotropy = 2;
flagstones.wrapS = flagstones.wrapT = THREE.RepeatWrapping;
export const bricks = masonry(4, 2, true);

export const capstone = texture(128, c => {
  c.fillStyle = '#272f49';
  c.fillRect(0, 0, 128, 128);
  shape(c, '#566482', 1, 9, 9, 1, 119, 1, 127, 9, 127, 119, 119, 127, 9, 127, 1, 119);
  shape(c, '#3b4966', 4, 12, 12, 4, 116, 4, 125, 12, 125, 116, 116, 125, 12, 125, 4, 116);
  c.strokeStyle = '#26344f';
  c.lineWidth = 2;
  c.strokeRect(14, 14, 100, 100);
  shape(c, '#8393ac30', 13, 15, 112, 15, 13, 98);
});

/** 八芒星羅盤，使用同一面印記標出起點、岔口和各大廳。 */
export const compass = texture(1024, c => {
  c.translate(512, 512);
  const ring = (r: number, w: number, color: string) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  };
  ring(247, 490, '#0d183d39');
  ring(464, 56, '#10243eac');
  for (const r of [492, 438, 345, 176]) ring(r, 5, '#ffffffb5');
  ring(407, 8, '#ffffff67');
  ring(328, 3, '#ffffff72');
  for (let i = 0; i < 48; i++) {
    c.rotate(TAU / 48);
    if (i % 6) shape(c, '#ffffffaf', 0, 451, 5, 469, 0, 481, -5, 469);
    else shape(c, '#fff', 0, 422, 21, 465, 0, 506, -21, 465);
  }
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? 269 : 391;
    c.rotate(TAU / 8);
    shape(c, '#ffffff4f', 0, r, -69, 94, 0, 51);
    shape(c, '#ffffffa0', 0, r, 69, 94, 0, 51);
    shape(c, '#14264092', 0, r * 0.8, -23, 106, 0, 79, 23, 106);
  }
  ring(54, 10, '#ffffffc0');
  shape(c, '#fff', 0, -37, 37, 0, 0, 37, -37, 0);
});

/** 王房地板採用卡隆的齒輪輪廓，中央留暗以便判讀攻擊。 */
export const clockwork = texture(1024, c => {
  c.translate(512, 512);
  for (let i = 0; i < 32; i++) {
    c.rotate(TAU / 32);
    shape(c, '#e0a154b0', -31, 434, -25, 491, 25, 491, 31, 434);
    if (i % 4 === 0) shape(c, '#f6c47580', -19, 368, -6, 128, 6, 128, 19, 368);
  }
  for (const [r, width, color] of [
    [499, 6, '#ffd78d'], [404, 71, '#30293cc9'], [442, 9, '#f8c675'], [420, 3, '#bd894e'],
    [368, 6, '#edb566'], [320, 3, '#daa05d8a'], [146, 5, '#fec8788a'], [111, 7, '#daa05d9a'],
  ] as const) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    c.arc(0, 0, r, 0, TAU);
    c.stroke();
  }
  for (let i = 0; i < 64; i++) {
    c.rotate(TAU / 64);
    if (i % 8) shape(c, '#ffcf7d99', -3, 390, -3, 405, 3, 405, 3, 390);
    else shape(c, '#ffdc87', -18, 403, 0, 347, 18, 403, 0, 433);
  }
  shape(c, '#f4bf6b9c', 0, 91, 17, 17, 91, 0, 17, -17, 0, -91, -17, -17, -91, 0, -17, 17);
});

export const springPool = texture(256, c => {
  c.translate(128, 128);
  const fill = c.createRadialGradient(0, 0, 0, 0, 0, 119);
  fill.addColorStop(0, '#065966d9');
  fill.addColorStop(0.8, '#0b8f83c9');
  fill.addColorStop(1, '#91ffb9d9');
  c.fillStyle = fill;
  c.beginPath();
  c.arc(0, 0, 119, 0, TAU);
  c.fill();
  c.strokeStyle = '#adffdf';
  c.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    c.rotate(Math.PI / 2);
    c.beginPath();
    c.arc(0, 0, 95, 0.16, 1.41);
    c.stroke();
    shape(c, '#caffbd', -8, 95, 0, 76, 8, 95, 0, 110);
  }
});

/** 紋尖朝上，依走道朝向旋轉。 */
export const arrow = texture(128, c => {
  c.shadowColor = '#ffbd49';
  c.shadowBlur = 10;
  shape(c, '#fffad2', 64, 12, 116, 69, 64, 45, 12, 69);
  shape(c, '#ffcb63', 64, 58, 76, 78, 64, 107, 52, 78);
});

export const portcullis = texture(512, c => {
  c.fillStyle = '#11152e77';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 12; i++) {
    const x = 14 + i * 44;
    c.fillStyle = '#11192e';
    c.fillRect(x - 8, 0, 16, 512);
    c.fillStyle = '#50506a';
    c.fillRect(x - 3, 0, 6, 512);
    shape(c, '#c69456', x, 21, x + 10, 70, x, 115, x - 10, 70);
  }
  for (const y of [0, 223, 466]) {
    c.fillStyle = '#25283d';
    c.fillRect(0, y, 512, 46);
    c.fillStyle = '#b48750';
    c.fillRect(0, y, 512, 6);
    c.fillRect(0, y + 40, 512, 6);
  }
  shape(c, '#ffd98a', 256, 81, 335, 246, 256, 411, 177, 246);
  shape(c, '#1a2948', 256, 100, 326, 246, 256, 392, 186, 246);
  shape(c, '#ffdb8f', 256, 153, 267, 224, 302, 246, 267, 268, 256, 339, 245, 268, 210, 246, 245, 224);
});

/** 水面在牆腳下方，稀疏的細紋隨時間緩移。 */
export const water = texture(512, c => {
  const rand = rng(32);
  c.fillStyle = '#0c162f';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 140; i++) {
    const x = rand() * 512, y = rand() * 512;
    const s = 3 + rand() ** 2 * 38;
    for (const u of [x, x < 256 ? x + 512 : x - 512]) {
      shape(c, '#2243625a', u - s, y, u, y - 2, u + s, y, u + s * 0.7, y + 2, u - s * 0.8, y + 2.5);
      if (i % 4 === 0) shape(c, '#4783a15a', u - s, y, u - s * 0.4, y - 1.7, u + s * 0.5, y);
    }
  }
});
water.wrapS = water.wrapT = THREE.RepeatWrapping;

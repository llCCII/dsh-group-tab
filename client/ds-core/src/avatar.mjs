// 默认像素头像：由成员 id 稳定哈希生成 5×5 对称像素脸，不依赖网络与图片资源。

import { fnv1a } from './util.mjs';

const PALETTES = [
  ['#f6e2c3', '#7a4a2b', '#d9774c'],
  ['#dcecff', '#2f5d8a', '#8fb7e0'],
  ['#e8f3d6', '#3f6b2e', '#9cc97a'],
  ['#fde2e4', '#9a3552', '#f0a3b0'],
  ['#efe6ff', '#55408a', '#b7a4e8'],
  ['#fff3c4', '#8a6414', '#ecc94b'],
  ['#d9f5f2', '#24706b', '#7fd1c9'],
  ['#ffe5d0', '#99511f', '#f3a86c'],
];

export function createDefaultAvatar(React) {
  if (!React || typeof React.createElement !== 'function') {
    throw new TypeError('createDefaultAvatar(React) 需要宿主注入 React');
  }
  const h = React.createElement;
  function DefaultAvatar(props) {
    const member = props && props.member ? props.member : null;
    const size = props && Number.isFinite(props.size) && props.size > 0 ? props.size : 36;
    const id = member && typeof member.id === 'string' ? member.id : '';
    const hash = fnv1a(id || '?');
    const pal = PALETTES[hash % PALETTES.length];
    const cells = [];
    const seen = new Set();
    let bits = hash >>> 0;
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 3; x++) {
        bits = (Math.imul(bits, 1664525) + 1013904223) >>> 0;
        const on = ((bits >>> 24) & 7) < 4;
        if (!on) continue;
        const coords = [[x, y]];
        if (x < 2) coords.push([4 - x, y]);
        for (const [cx, cy] of coords) {
          const k = cx + ',' + cy;
          if (!seen.has(k)) { seen.add(k); cells.push([cx, cy]); }
        }
      }
    }
    if (!cells.length) {
      cells.push([2, 1], [2, 2], [1, 2], [3, 2], [2, 3]);
    }
    const rects = [h('rect', { key: 'bg', x: 0, y: 0, width: 5, height: 5, fill: pal[0] })];
    // 眼睛/嘴部点缀：保持像素风、由 id 决定
    const accent = [];
    if ((hash & 3) !== 0) accent.push([1, 2], [3, 2]);
    if ((hash & 12) === 0) accent.push([2, 3]);
    for (const [ax, ay] of accent) {
      const k = ax + ',' + ay;
      if (!seen.has(k)) { seen.add(k); cells.push([ax, ay]); }
    }
    cells.forEach(([cx, cy], i) => {
      rects.push(h('rect', { key: 'c' + i, x: cx, y: cy, width: 1, height: 1, fill: pal[1] }));
    });
    if (accent.length) {
      accent.forEach(([ax, ay], i) => {
        rects.push(h('rect', { key: 'a' + i, x: ax, y: ay, width: 1, height: 1, fill: pal[2] }));
      });
    }
    return h('svg', {
      viewBox: '0 0 5 5',
      width: size,
      height: size,
      className: 'dsc-avatar-svg',
      'aria-hidden': 'true',
      focusable: 'false',
      shapeRendering: 'crispEdges',
      'data-avatar-seed': hash.toString(36),
    }, rects);
  }
  DefaultAvatar.displayName = 'DsCoreDefaultAvatar';
  return DefaultAvatar;
}
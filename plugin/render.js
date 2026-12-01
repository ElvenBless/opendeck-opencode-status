'use strict';

const zlib = require('zlib');

const W = 112;
const H = 112;

const COLORS = {
  bg: [11, 15, 20],
  panel: [17, 24, 39],
  text: [229, 231, 235],
  muted: [148, 163, 184],
  idle: [34, 197, 94],
  busy: [245, 158, 11],
  wait: [239, 68, 68],
  offline: [107, 114, 128],
  start: [56, 189, 248],
};

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function fillRect(buffer, width, height, x, y, w, h, color) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.floor(x + w));
  const y1 = Math.min(height, Math.floor(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * width + xx) * 3;
      buffer[i] = color[0];
      buffer[i + 1] = color[1];
      buffer[i + 2] = color[2];
    }
  }
}

function measure(text, scale) {
  return text.length * 6 * scale - scale;
}

function drawText(buffer, width, height, text, x, y, scale, color) {
  let cx = x;
  for (const raw of String(text).toUpperCase()) {
    const glyph = FONT[raw] || FONT['?'];
    for (let row = 0; row < 7; row++) {
      const line = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (line[col] === '1') {
          fillRect(buffer, width, height, cx + col * scale, y + row * scale, scale, scale, color);
        }
      }
    }
    cx += 6 * scale;
  }
}

function drawCentered(buffer, width, height, text, y, scale, color) {
  const x = Math.round((width - measure(text, scale)) / 2);
  drawText(buffer, width, height, text, x, y, scale, color);
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.min(99, Math.floor(total / 60));
  const seconds = total % 60;
  return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
}

function renderKey(status, now = Date.now(), options = {}) {
  const state = status && status.state ? status.state : 'offline';
  const starting = !!(status && status.starting);
  const launchFailed = !!(status && status.launchFailed);
  const showTimer = options.showTimer !== false;

  const accent = starting
    ? COLORS.start
    : launchFailed
      ? COLORS.wait
      : state === 'busy'
        ? COLORS.busy
        : state === 'wait'
          ? COLORS.wait
          : state === 'idle'
            ? COLORS.idle
            : COLORS.offline;

  const big = starting
    ? 'BOOT'
    : launchFailed
      ? 'OFF'
      : state === 'busy'
        ? 'WORK'
        : state === 'wait'
          ? 'WAIT'
          : state === 'idle'
            ? 'IDLE'
            : 'OFF';

  let line3 = starting ? 'START' : launchFailed ? 'ERROR' : 'NO LINK';
  if (!starting && !launchFailed) {
    if (state === 'busy') {
      const since = status.busySince || status.startedAt || now;
      line3 = showTimer ? formatDuration(now - since) : 'ACTIVE';
    } else if (state === 'idle') {
      line3 = 'READY';
    } else if (state === 'wait') {
      line3 = 'ACTION';
    }
  }

  let line4 = starting ? 'OPENCODE' : launchFailed ? 'NO APP' : 'NO SERVER';
  if (!starting && !launchFailed) {
    if (state === 'busy') {
      const n = status.activeCount || 1;
      line4 = n + (n === 1 ? ' SESSION' : ' SESSIONS');
    } else if (state === 'idle') {
      line4 = 'ALL DONE';
    } else if (state === 'wait') {
      const n = (status.permissions || 0) + (status.forms || 0);
      line4 = n > 1 ? 'REQUESTS' : 'NEEDS YOU';
    }
  }

  const buffer = Buffer.alloc(W * H * 3);
  fillRect(buffer, W, H, 0, 0, W, H, COLORS.bg);
  fillRect(buffer, W, H, 0, 0, W, 4, accent);
  fillRect(buffer, W, H, 8, 10, W - 16, 1, COLORS.panel);
  fillRect(buffer, W, H, 8, 101, W - 16, 1, COLORS.panel);

  drawCentered(buffer, W, H, 'OPENCODE', 14, 1, COLORS.muted);
  drawCentered(buffer, W, H, big, 30, 3, accent);
  drawCentered(buffer, W, H, line3, 64, 2, COLORS.text);
  drawCentered(buffer, W, H, line4, 88, 1, COLORS.muted);

  return encodePng(W, H, buffer);
}

function toDataUrl(png) {
  return 'data:image/png;base64,' + png.toString('base64');
}

function renderIcon(label, accent, size = 40) {
  const buffer = Buffer.alloc(size * size * 3);
  fillRect(buffer, size, size, 0, 0, size, size, COLORS.bg);
  fillRect(buffer, size, size, 0, 0, size, Math.max(2, Math.round(size / 14)), accent);
  const scale = size >= 64 ? 3 : 2;
  const text = String(label).toUpperCase().slice(0, 3);
  const x = Math.round((size - measure(text, scale)) / 2);
  const y = Math.round((size - 7 * scale) / 2) + Math.round(size / 20);
  drawText(buffer, size, size, text, x, y, scale, COLORS.text);
  return encodePng(size, size, buffer);
}

module.exports = {
  renderKey,
  renderIcon,
  toDataUrl,
  encodePng,
  formatDuration,
  COLORS,
};

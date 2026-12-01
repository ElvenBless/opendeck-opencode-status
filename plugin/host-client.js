'use strict';

const net = require('net');

const PIPE_NAME = process.env.FIFINE_DECK_PIPE || '\\\\.\\pipe\\fifine-deck-host';
const DEFAULT_TIMEOUT_MS = 800;

function callHost(command, payload = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const socket = net.connect(PIPE_NAME);

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(JSON.stringify({ id, command, payload }) + '\n');
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      const line = buffer.slice(0, newline);
      try {
        finish(JSON.parse(line));
      } catch {
        finish(null);
      }
    });
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(null));
  });
}

module.exports = { callHost, PIPE_NAME };

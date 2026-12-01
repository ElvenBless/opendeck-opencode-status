'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');

const PORT = 39009;
const LOG = path.join(os.tmpdir(), 'opendeck-opencode-status.log');
const logStart = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
const preview = path.join(__dirname, 'test-preview.png');

const wss = new WebSocketServer({ port: PORT });
let child;
let images = 0;

wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.event === 'registerPlugin') {
      console.log('registered', message.uuid);
      setTimeout(() => {
        socket.send(
          JSON.stringify({
            event: 'willAppear',
            context: 'test-context',
            payload: { settings: { pressToggles: false, showTimer: true } },
          }),
        );
      }, 200);
      return;
    }
    if (message.event === 'setImage') {
      images++;
      const image = message.payload && message.payload.image;
      if (image && image.startsWith('data:image/png;base64,') && !fs.existsSync(preview)) {
        fs.writeFileSync(preview, Buffer.from(image.split(',')[1], 'base64'));
      }
      return;
    }
  });
});

child = spawn(
  process.execPath,
  [
    path.join(__dirname, '..', 'plugin', 'index.js'),
    '-port',
    String(PORT),
    '-pluginUUID',
    'com.elvenbless.opencodestatus',
    '-registerEvent',
    'registerPlugin',
    '-info',
    '{"application":{"language":"en"}}',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

child.stdout.on('data', (chunk) => process.stdout.write('[plugin] ' + chunk));
child.stderr.on('data', (chunk) => process.stderr.write('[plugin:err] ' + chunk));

setTimeout(() => {
  console.log('images:', images);
  const fresh = fs.readFileSync(LOG, 'utf8').slice(logStart);
  console.log('--- log ---');
  console.log(fresh.trim().split(/\r?\n/).slice(-12).join('\n'));
  if (child) child.kill();
  wss.close();
  process.exit(images > 0 ? 0 : 1);
}, 7000);

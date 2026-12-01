'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { OpenCodeClient } = require('./status');
const { renderKey, toDataUrl } = require('./render');
const { toggleOpenCode } = require('./window');

const LOG_FILE = path.join(os.tmpdir(), 'opendeck-opencode-status.log');
const TRIGGER_DEBOUNCE_MS = 120;
const SAFETY_POLL_MS = 5000;
const DEFAULT_SETTINGS = { pressToggles: true, showTimer: true, host: '', port: '', password: '' };

function log(message) {
  try {
    const line = '[' + new Date().toISOString() + '] ' + message + '\n';
    try {
      const stat = fs.statSync(LOG_FILE);
      if (stat.size > 512 * 1024) fs.writeFileSync(LOG_FILE, '');
    } catch {}
    fs.appendFileSync(LOG_FILE, line, 'utf8');
  } catch {}
}

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : fallback;
}

class OpenCodeStatusPlugin {
  constructor() {
    this.port = argValue('-port', '');
    this.uuid = argValue('-pluginUUID', '');
    this.registerEvent = argValue('-registerEvent', 'registerPlugin');
    this.info = argValue('-info', '{}');

    this.client = new OpenCodeClient();
    this.contexts = new Map();
    this.settings = new Map();
    this.status = null;
    this.lastSent = new Map();
    this.keyStates = new Map();
    this.startedAt = Date.now();
    this.renderTimer = null;
    this.safetyTimer = null;
    this.refreshTimer = null;
    this.eventAbort = null;
    this.monitoring = false;
    this.ws = null;
    this.startingUntil = 0;
    this.launchFailedUntil = 0;
    this.lastTriggerAt = 0;
  }

  start() {
    if (!this.port) {
      log('missing -port argument');
      process.exit(1);
    }

    log('starting plugin, port=' + this.port + ', uuid=' + this.uuid);
    this.ws = new WebSocket('ws://127.0.0.1:' + this.port);

    this.ws.on('open', () => {
      log('connected to OpenDeck');
      this.ws.send(JSON.stringify({ uuid: this.uuid, event: this.registerEvent }));
    });

    this.ws.on('message', (data) => {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      this.onMessage(message);
    });

    this.ws.on('close', () => {
      log('OpenDeck connection closed');
      this.stopMonitoring();
      process.exit(0);
    });

    this.ws.on('error', (error) => {
      log('OpenDeck connection error: ' + error.message);
      process.exit(1);
    });

    process.on('uncaughtException', (error) => {
      log('uncaughtException: ' + (error && error.stack ? error.stack : error));
    });
    process.on('unhandledRejection', (error) => {
      log('unhandledRejection: ' + (error && error.stack ? error.stack : error));
    });
  }

  onMessage(message) {
    switch (message.event) {
      case 'willAppear': {
        const settings = { ...DEFAULT_SETTINGS, ...(message.payload && message.payload.settings) };
        this.contexts.set(message.context, message);
        this.settings.set(message.context, settings);
        this.lastSent.delete(message.context);
        log('willAppear ' + message.context);
        this.syncClientConfig();
        this.startMonitoring();
        this.push(message.context, true);
        break;
      }
      case 'willDisappear': {
        this.contexts.delete(message.context);
        this.settings.delete(message.context);
        this.lastSent.delete(message.context);
        this.clearKeyState(message.context);
        log('willDisappear ' + message.context);
        if (this.contexts.size === 0) this.stopMonitoring();
        break;
      }
      case 'didReceiveSettings': {
        const settings = { ...DEFAULT_SETTINGS, ...(message.payload && message.payload.settings) };
        this.settings.set(message.context, settings);
        this.lastSent.delete(message.context);
        log('settings ' + message.context + ' ' + JSON.stringify({ ...settings, password: settings.password ? '***' : '' }));
        this.syncClientConfig();
        this.push(message.context, true);
        break;
      }
      case 'keyDown':
        this.handleKeyDown(message.context);
        break;
      case 'keyUp':
        this.handleKeyUp(message.context);
        break;
      case 'systemDidWakeUp':
        this.refreshNow();
        break;
      default:
        break;
    }
  }

  handleKeyDown(context) {
    log('keyDown ' + context);
    const existing = this.keyStates.get(context);
    if (existing && existing.pressed) return;

    const state = {
      pressed: true,
      handled: false,
      timer: setTimeout(() => {
        if (!state.pressed || state.handled) return;
        state.handled = true;
        log('trigger (timer) ' + context);
        void this.trigger(context);
      }, 150),
    };
    this.keyStates.set(context, state);
  }

  handleKeyUp(context) {
    log('keyUp ' + context);
    const state = this.keyStates.get(context);
    if (!state) return;

    state.pressed = false;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    if (!state.handled) {
      state.handled = true;
      log('trigger (keyUp) ' + context);
      void this.trigger(context);
    }
    this.keyStates.delete(context);
  }

  clearKeyState(context) {
    const state = this.keyStates.get(context);
    if (!state) return;
    if (state.timer) clearTimeout(state.timer);
    this.keyStates.delete(context);
  }

  async trigger(context) {
    const now = Date.now();
    if (now - this.lastTriggerAt < TRIGGER_DEBOUNCE_MS) {
      log('trigger suppressed (debounce) ' + context);
      return;
    }
    this.lastTriggerAt = now;

    const settings = this.settings.get(context) || DEFAULT_SETTINGS;
    if (settings.pressToggles !== false) {
      try {
        const result = await toggleOpenCode();
        if (result.ok) {
          log('OpenCode window: ' + result.action + ' (' + result.via + ')');
          if (result.action === 'started') {
            this.startingUntil = now + 25000;
            this.launchFailedUntil = 0;
            this.client.invalidate();
          }
        } else {
          log('OpenCode toggle failed: ' + result.error);
          this.launchFailedUntil = now + 10000;
        }
        this.renderCurrent();
      } catch (error) {
        log('OpenCode toggle error: ' + (error && error.message ? error.message : error));
      }
    }

    this.refreshNow();
  }

  syncClientConfig() {
    const merged = { host: '', port: '', password: '' };
    for (const context of this.contexts.keys()) {
      const settings = this.settings.get(context) || {};
      if (!merged.host && settings.host) merged.host = String(settings.host);
      if (!merged.port && settings.port) merged.port = String(settings.port);
      if (!merged.password && settings.password) merged.password = String(settings.password);
    }
    if (!this.client.configure(merged)) return;

    this.lastSent.clear();
    log(
      'endpoint ' +
        this.client.origin +
        (this.client.forcedPort ? ':' + this.client.forcedPort : ' (auto port)'),
    );

    if (!this.monitoring) return;
    if (this.eventAbort) {
      this.eventAbort.abort();
      this.eventAbort = null;
    }
    void this.refreshNow();
    this.startEvents();
  }

  startMonitoring() {
    if (this.monitoring) return;
    this.monitoring = true;
    log('monitoring started');
    void this.refreshNow();
    this.startRenderTicker();
    this.startSafetyPoll();
    this.startEvents();
  }

  stopMonitoring() {
    if (!this.monitoring) return;
    this.monitoring = false;
    log('monitoring stopped');
    if (this.renderTimer) {
      clearInterval(this.renderTimer);
      this.renderTimer = null;
    }
    if (this.safetyTimer) {
      clearInterval(this.safetyTimer);
      this.safetyTimer = null;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.eventAbort) {
      this.eventAbort.abort();
      this.eventAbort = null;
    }
  }

  startRenderTicker() {
    if (this.renderTimer) return;
    this.renderTimer = setInterval(() => {
      if (!this.status) return;
      const anyTimer = [...this.contexts.keys()].some(
        (context) => (this.settings.get(context) || DEFAULT_SETTINGS).showTimer !== false,
      );
      if (this.status.state === 'busy' && anyTimer) {
        this.applyAll(this.status);
      }
    }, 1000);
  }

  startSafetyPoll() {
    if (this.safetyTimer) return;
    this.safetyTimer = setInterval(() => {
      if (this.monitoring) void this.refreshNow();
    }, SAFETY_POLL_MS);
  }

  startEvents() {
    if (this.eventAbort) return;
    const controller = new AbortController();
    this.eventAbort = controller;
    void this.eventLoop('session.status', controller);
  }

  async eventLoop(type, controller) {
    while (this.monitoring && this.eventAbort === controller && !controller.signal.aborted) {
      try {
        await this.client.subscribe(
          type,
          (event) => {
            if (!event || event.type === 'server.connected') return;
            this.scheduleRefresh();
          },
          controller.signal,
        );
      } catch (error) {
        if (this.eventAbort !== controller || controller.signal.aborted) break;
        log('event stream ' + type + ' error: ' + (error && error.message ? error.message : error));
        this.client.invalidate();
      }

      if (this.eventAbort !== controller || controller.signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  scheduleRefresh() {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      if (this.monitoring) void this.refreshNow();
    }, 100);
  }

  async refreshNow() {
    if (!this.monitoring && this.contexts.size === 0) return;
    try {
      const status = await this.client.refresh();
      const previous = this.status;
      this.status = status;
      if (status.state !== 'offline') {
        this.startingUntil = 0;
        this.launchFailedUntil = 0;
      }
      if (status.state === 'busy' && (!previous || previous.state !== 'busy')) {
        this.startedAt = Date.now();
      }
      if (status.state === 'busy' && !status.busySince) status.busySince = this.startedAt;
      if (!previous || previous.state !== status.state) {
        log(
          'state -> ' +
            status.state +
            ' active=' +
            (status.activeCount || 0) +
            ' permissions=' +
            (status.permissions || 0) +
            ' forms=' +
            (status.forms || 0) +
            ' port=' +
            (status.port || '?'),
        );
      }
      this.applyAll(status);
    } catch (error) {
      log('refresh failed: ' + (error && error.stack ? error.stack : error));
    }
  }

  view(status) {
    const now = Date.now();
    return {
      ...(status || { state: 'offline' }),
      starting: now < this.startingUntil,
      launchFailed: now < this.launchFailedUntil,
    };
  }

  renderCurrent() {
    this.applyAll(this.status || { state: 'offline' });
  }

  applyAll(status) {
    const now = Date.now();
    const view = this.view(status);
    for (const context of this.contexts.keys()) {
      const settings = this.settings.get(context) || DEFAULT_SETTINGS;
      const png = renderKey(view, now, { showTimer: settings.showTimer !== false });
      this.apply(context, view, toDataUrl(png), now);
    }
  }

  apply(context, status, image, now) {
    const state = status && status.state ? status.state : 'offline';
    const settings = this.settings.get(context) || DEFAULT_SETTINGS;
    const timer = state === 'busy' && settings.showTimer !== false ? Math.floor(now / 1000) : 0;
    const flags = (status.starting ? 'S' : '') + (status.launchFailed ? 'F' : '');
    const key =
      state +
      '|' +
      timer +
      '|' +
      (status.activeCount || 0) +
      '|' +
      (status.permissions || 0) +
      (status.forms || 0) +
      '|' +
      flags;
    if (this.lastSent.get(context) === key) return;
    this.lastSent.set(context, key);
    this.send(context, 'setImage', { target: 0, image });
    this.send(context, 'setTitle', { target: 0, title: '' });
  }

  push(context, force) {
    if (!this.status) {
      this.refreshNow();
      return;
    }
    if (force) {
      this.lastSent.delete(context);
    }
    this.applyAll(this.status);
  }

  send(context, event, payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ event, context, payload }));
  }
}

new OpenCodeStatusPlugin().start();

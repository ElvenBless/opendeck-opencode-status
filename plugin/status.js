'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CONFIG_DIRS = [
  process.env.XDG_CONFIG_HOME && path.join(process.env.XDG_CONFIG_HOME, 'opencode'),
  path.join(os.homedir(), '.config', 'opencode'),
].filter(Boolean);

const DESKTOP_DATA_DIRS = [
  process.env.APPDATA && path.join(process.env.APPDATA, 'ai.opencode.desktop'),
  path.join(os.homedir(), 'Library', 'Application Support', 'ai.opencode.desktop'),
  path.join(os.homedir(), '.config', 'ai.opencode.desktop'),
].filter(Boolean);

function readServiceConfig() {
  for (const dir of CONFIG_DIRS) {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'service.json'), 'utf8'));
      if (cfg && typeof cfg.password === 'string') return cfg;
    } catch {}
  }
  return null;
}

function discoverPortFromLogs() {
  let best = null;
  for (const dir of DESKTOP_DATA_DIRS) {
    const logsDir = path.join(dir, 'logs');
    let entries;
    try {
      entries = fs.readdirSync(logsDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(logsDir, entry.name, 'main.log');
      try {
        const stat = fs.statSync(file);
        if (best && stat.mtimeMs <= best.mtimeMs) continue;
        const text = fs.readFileSync(file, 'utf8');
        const matches = text.match(/url:\s*'http:\/\/127\.0\.0\.1:(\d+)'/g);
        if (!matches || matches.length === 0) continue;
        const last = matches[matches.length - 1];
        const port = Number(last.match(/:(\d+)'/)[1]);
        if (port > 0) best = { port, mtimeMs: stat.mtimeMs };
      } catch {}
    }
  }
  return best ? best.port : null;
}

function discoverPortFromNetstat() {
  if (process.platform !== 'win32') return null;
  try {
    const task = execFileSync(
      'tasklist',
      ['/FI', 'IMAGENAME eq opencode-cli.exe', '/FO', 'CSV', '/NH'],
      { encoding: 'utf8', timeout: 3000, windowsHide: true },
    );
    const pids = new Set();
    for (const line of task.split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)"/);
      if (m && /opencode-cli/i.test(m[1])) pids.add(m[2]);
    }
    if (pids.size === 0) return null;
    const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)$/);
      if (m && pids.has(m[2])) return Number(m[1]);
    }
  } catch {}
  return null;
}

function withTimeout(ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { controller, done: () => clearTimeout(timer) };
}

function parseHost(raw) {
  const value = String(raw || '').trim();
  if (!value) return { origin: 'http://127.0.0.1', port: null };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'http://' + value;
  try {
    const url = new URL(withScheme);
    const port = url.port ? Number(url.port) : null;
    return { origin: url.protocol + '//' + url.hostname, port };
  } catch {
    return { origin: 'http://127.0.0.1', port: null };
  }
}

class OpenCodeClient {
  constructor(options = {}) {
    this.timeoutMs = options.timeoutMs || 2500;
    this.origin = null;
    this.forcedPort = null;
    this.passwordOverride = null;
    this.base = null;
    this.port = null;
    this.password = null;
    this.config = null;
    this.lastDiscovery = 0;
    this.lastError = null;
    this.configure(options);
  }

  // Applies user settings. Returns true when the endpoint changed and any
  // cached discovery state was dropped.
  configure(options = {}) {
    const host = parseHost(options.host);
    const port =
      Number.isInteger(Number(options.port)) && Number(options.port) > 0
        ? Number(options.port)
        : host.port;
    const password =
      typeof options.password === 'string' && options.password.length > 0
        ? options.password
        : null;

    if (this.origin === host.origin && this.forcedPort === port && this.passwordOverride === password) {
      return false;
    }

    this.origin = host.origin;
    this.forcedPort = port;
    this.passwordOverride = password;
    if (password) this.password = password;
    this.base = null;
    this.port = null;
    this.lastDiscovery = 0;
    this.lastError = null;
    return true;
  }

  loadCredentials() {
    if (this.passwordOverride) {
      this.password = this.passwordOverride;
      return true;
    }
    this.password = null;
    const cfg = readServiceConfig();
    if (cfg) {
      this.config = cfg;
      if (cfg.password) this.password = cfg.password;
      return true;
    }
    return false;
  }

  authHeader() {
    return 'Basic ' + Buffer.from('opencode:' + (this.password || ''), 'utf8').toString('base64');
  }

  async request(pathname) {
    const { controller, done } = withTimeout(this.timeoutMs);
    try {
      const res = await fetch(this.base + pathname, {
        headers: {
          authorization: this.authHeader(),
          accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (res.status === 401) {
        this.loadCredentials();
        const retry = await fetch(this.base + pathname, {
          headers: {
            authorization: this.authHeader(),
            accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (!retry.ok) throw new Error('HTTP ' + retry.status + ' from ' + this.base);
        return await retry.json();
      }
      if (!res.ok) throw new Error('HTTP ' + res.status + ' from ' + this.base);
      return await res.json();
    } finally {
      done();
    }
  }

  async discover() {
    this.loadCredentials();
    const now = Date.now();
    if (this.base && now - this.lastDiscovery < 5000) return true;

    const candidates = [];
    if (this.forcedPort) {
      candidates.push(this.forcedPort);
    } else {
      if (process.env.OPENCODE_PORT) candidates.push(Number(process.env.OPENCODE_PORT));
      if (process.env.OPENCODE_URL) {
        const m = String(process.env.OPENCODE_URL).match(/:(\d+)/);
        if (m) candidates.push(Number(m[1]));
      }
      const fromLogs = discoverPortFromLogs();
      if (fromLogs) candidates.push(fromLogs);
      const fromNetstat = discoverPortFromNetstat();
      if (fromNetstat) candidates.push(fromNetstat);
    }

    const origin = this.origin || 'http://127.0.0.1';
    const unique = [...new Set(candidates.filter((p) => Number.isInteger(p) && p > 0))];
    for (const port of unique) {
      const base = origin + ':' + port;
      try {
        const { controller, done } = withTimeout(1500);
        const res = await fetch(base + '/api/info', {
          headers: { authorization: this.authHeader(), accept: 'application/json' },
          signal: controller.signal,
        });
        done();
        if (res.ok || res.status === 401) {
          this.port = port;
          this.base = base;
          this.lastDiscovery = now;
          this.lastError = null;
          return true;
        }
      } catch {}
    }
    this.lastDiscovery = now;
    this.base = null;
    this.lastError = this.forcedPort
      ? 'OpenCode server not reachable at ' + origin + ':' + this.forcedPort
      : 'OpenCode server not found';
    return false;
  }

  invalidate() {
    this.base = null;
    this.lastDiscovery = 0;
  }

  async ensureBase() {
    if (this.base) return true;
    return await this.discover();
  }

  async subscribe(type, onEvent, signal) {
    if (!(await this.ensureBase())) {
      throw new Error('OpenCode server not found');
    }

    const url = this.base + '/api/event?types=' + encodeURIComponent(type);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      let response = await fetch(url, {
        headers: {
          authorization: this.authHeader(),
          accept: 'text/event-stream',
        },
        signal: controller.signal,
      });

      if (response.status === 401) {
        this.loadCredentials();
        response = await fetch(url, {
          headers: {
            authorization: this.authHeader(),
            accept: 'text/event-stream',
          },
          signal: controller.signal,
        });
      }

      if (!response.ok || !response.body) {
        throw new Error('HTTP ' + response.status);
      }

      await this.readEventStream(response, onEvent, controller.signal);
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async readEventStream(response, onEvent, signal) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, '');
          buffer = buffer.slice(index + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            onEvent(JSON.parse(payload));
          } catch {}
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {}
    }
  }

  async refresh() {
    if (process.env.OPENCODE_STATUS_FORCE_OFFLINE === '1') {
      return { state: 'offline', reason: 'forced offline (test hook)' };
    }
    if (!this.password) this.loadCredentials();
    if (!(await this.discover())) {
      return { state: 'offline', reason: this.lastError || 'OpenCode server not found' };
    }

    try {
      const activeResponse = await this.request('/api/session/active');
      const activeMap = (activeResponse && activeResponse.data) || {};
      const ids = Object.keys(activeMap).filter((id) => activeMap[id] && activeMap[id].type === 'running');

      const sessions = [];
      for (const id of ids.slice(0, 8)) {
        try {
          const response = await this.request('/api/session/' + encodeURIComponent(id));
          if (response && response.data) sessions.push(response.data);
        } catch {}
      }

      const directories = [
        ...new Set(
          sessions
            .map((s) => s.location && s.location.directory)
            .filter((d) => typeof d === 'string' && d.length > 0),
        ),
      ];

      let permissions = 0;
      let forms = 0;
      for (const directory of directories.slice(0, 8)) {
        const query = '?location[directory]=' + encodeURIComponent(directory);
        try {
          const p = await this.request('/api/permission/request' + query);
          permissions += Array.isArray(p.data) ? p.data.length : 0;
        } catch {}
        try {
          const f = await this.request('/api/form' + query);
          forms += Array.isArray(f.data) ? f.data.length : 0;
        } catch {}
      }

      const busySince = sessions
        .map((s) => s.time && s.time.busy)
        .filter((n) => typeof n === 'number' && n > 0);

      let state = 'idle';
      if (permissions + forms > 0) state = 'wait';
      else if (ids.length > 0) state = 'busy';

      return {
        state,
        port: this.port,
        sessions: sessions.map((s) => ({
          id: s.id,
          title: s.title || '',
          agent: s.agent || '',
          directory: s.location && s.location.directory,
          busySince: s.time && s.time.busy,
        })),
        activeCount: ids.length,
        permissions,
        forms,
        busySince: busySince.length ? Math.min(...busySince) : null,
      };
    } catch (error) {
      this.lastError = String((error && error.message) || error);
      this.base = null;
      return { state: 'offline', reason: this.lastError, port: this.port };
    }
  }
}

module.exports = { OpenCodeClient, readServiceConfig, discoverPortFromLogs, discoverPortFromNetstat };

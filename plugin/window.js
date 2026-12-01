'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { callHost } = require('./host-client');

function findOpenCodeDesktop() {
  const explicit = process.env.OPENCODE_DESKTOP_EXE;
  if (explicit && fs.existsSync(explicit)) return explicit;

  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = [
    path.join(local, 'Programs', '@opencode-aidesktop', 'OpenCode.exe'),
    path.join(local, 'Programs', 'opencode', 'OpenCode.exe'),
    path.join(local, 'Programs', '@opencode', 'OpenCode.exe'),
    path.join(local, 'OpenCode', 'OpenCode.exe'),
    path.join(programFiles, 'OpenCode', 'OpenCode.exe'),
    path.join(programFilesX86, 'OpenCode', 'OpenCode.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

async function toggleOpenCode() {
  // Prefer the optional FifineDeck.Host on Windows: it can minimize/restore
  // and focus the existing window without spawning PowerShell.
  const host = await callHost('opencode.toggle');
  if (host && host.ok) {
    const action = (host.result && host.result.action) || 'ok';
    return { ok: true, action, via: 'host' };
  }

  if (process.platform === 'win32') {
    const executable = findOpenCodeDesktop();
    if (!executable) {
      return { ok: false, error: 'OpenCode desktop executable not found' };
    }
    try {
      const child = spawn(executable, [], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
      return { ok: true, action: 'focused', via: 'launch' };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  if (process.platform === 'darwin') {
    try {
      execFileSync('open', ['-a', 'OpenCode'], { timeout: 5000 });
      return { ok: true, action: 'focused', via: 'open' };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  // Linux: focus an existing window if wmctrl is available. Focusing is
  // desktop-specific, so this is best-effort; the status itself is unaffected.
  try {
    execFileSync('wmctrl', ['-a', 'OpenCode'], { timeout: 3000 });
    return { ok: true, action: 'focused', via: 'wmctrl' };
  } catch (error) {
    return { ok: false, error: 'OpenCode window not found (install wmctrl to focus on Linux)' };
  }
}

module.exports = { toggleOpenCode, findOpenCodeDesktop };

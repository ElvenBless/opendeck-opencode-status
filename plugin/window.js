'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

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

// Toggles the main OpenCode window with plain Win32 calls, so the plugin has no
// dependency on any other host process: minimize when focused, restore/focus
// otherwise. The script is passed encoded to avoid any quoting issues.
const WINDOWS_TOGGLE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class OpenCodeWindow {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$proc = Get-Process -Name OpenCode -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } |
  Select-Object -First 1
if (-not $proc) { 'none'; exit 0 }
$handle = $proc.MainWindowHandle
if (([OpenCodeWindow]::GetForegroundWindow() -eq $handle) -and (-not [OpenCodeWindow]::IsIconic($handle))) {
  [OpenCodeWindow]::ShowWindow($handle, 6) | Out-Null
  'minimized'
} elseif ([OpenCodeWindow]::IsIconic($handle)) {
  [OpenCodeWindow]::ShowWindow($handle, 9) | Out-Null
  [OpenCodeWindow]::SetForegroundWindow($handle) | Out-Null
  'restored'
} else {
  [OpenCodeWindow]::SetForegroundWindow($handle) | Out-Null
  'focused'
}
`;

function runPowerShell(script, timeoutMs) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true },
      (error, stdout) => {
        const action = String(stdout || '').trim().split(/\r?\n/).pop();
        if (error || !action || action === 'none') resolve(null);
        else resolve(action);
      },
    );
  });
}

function launchOpenCode() {
  const executable = findOpenCodeDesktop();
  if (!executable) {
    return { ok: false, error: 'OpenCode desktop executable not found' };
  }
  try {
    const child = execFile(executable, [], { windowsHide: false });
    child.unref();
    return { ok: true, action: 'started', via: 'launch' };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

async function toggleOpenCode() {
  if (process.platform === 'win32') {
    const action = await runPowerShell(WINDOWS_TOGGLE_SCRIPT, 6000);
    if (action) return { ok: true, action, via: 'win32' };
    return launchOpenCode();
  }

  if (process.platform === 'darwin') {
    try {
      execFileSync('open', ['-a', 'OpenCode'], { timeout: 5000 });
      return { ok: true, action: 'focused', via: 'open' };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  // Linux: focusing is desktop-specific, so this is best-effort.
  try {
    execFileSync('wmctrl', ['-a', 'OpenCode'], { timeout: 3000 });
    return { ok: true, action: 'focused', via: 'wmctrl' };
  } catch (error) {
    return { ok: false, error: 'OpenCode window not found (install wmctrl to focus on Linux)' };
  }
}

module.exports = { toggleOpenCode, findOpenCodeDesktop };

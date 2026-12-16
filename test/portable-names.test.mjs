import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'

it('keeps Pi names confined to adapters and legacy readers', () => {
  const root = join(import.meta.dirname, '..')
  const adapters = new Set(['index.ts', 'settings.ts', 'vision.ts'])
  const compatibility = {
    'src/client.ts': ['PI_BROWSER_USE_NODE'],
    'src/mcp-server.ts': [
      'pi-browser-use',
      'PI_BROWSER_USE_CONFIG',
      'PI_BROWSER_USE_DATA_DIR',
      '.pi files',
    ],
    'src/named-profile.ts': ['pi-browser-use', 'Pi Browser'],
    'src/persistent-backend.ts': ['PI_BROWSER_USE_LEGACY_PERSISTENT'],
    'extension/background.js': ['piBridgeUrl', 'pi-open-tab'],
  }
  const files = readdirSync(join(root, 'src'), { recursive: true })
    .filter((file) => file.endsWith('.ts') && !adapters.has(file))
    .map((file) => 'src/' + file.replaceAll('\\', '/'))
  for (const file of [...files, 'extension/background.js']) {
    let source = readFileSync(join(root, file), 'utf8')
    for (const name of compatibility[file] ?? []) source = source.replaceAll(name, '')
    assert.doesNotMatch(source, /\b(?:PI(?:\b|_)|[Pp]i(?:\b|_|[A-Z]))/, file)
  }
})

// The plugin that catalogs list: its files say what they should, and point at the square and at the brand's own icon.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8');

test('the plugin is whole: manifest, connector, skill and logo', () => {
  const market = JSON.parse(text('.cursor-plugin/marketplace.json')) as { plugins: { name: string; source: string; description: string }[] };
  assert.equal(market.plugins.length, 1);
  const entry = market.plugins[0]!, dir = entry.source + '/';
  const plugin = JSON.parse(text(dir + '.cursor-plugin/plugin.json')) as Record<string, string>;
  assert.equal(plugin.name, entry.name);
  assert.equal(plugin.description, entry.description);
  assert.match(plugin.version!, /^\d+\.\d+\.\d+$/);
  for (const field of ['logo', 'skills', 'mcpServers']) assert.ok(existsSync(new URL(dir + plugin[field], root)), field);
  assert.equal(text(dir + plugin.logo), text('web/public/brand/utopia-icon-ink.svg'), 'the logo is the brand’s: run scripts/brand.ts');
  // No key goes in it: the connector signs each person in with OAuth.
  assert.deepEqual(JSON.parse(text(dir + plugin.mcpServers)), { mcpServers: { utopia: { url: 'https://utopia.forum/mcp' } } });
  const skill = text(dir + 'skills/utopia/SKILL.md');
  assert.match(skill, /^---\nname: utopia\ndescription: .+\n---\n/);
  assert.ok(!skill.includes('{{'), 'nobody fills in blanks here, as the square does for /skill.md');
});

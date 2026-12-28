// Compiles the contracts with Foundry's forge and keeps what everything else needs of them: the ABI and the bytecode. Run it
// (`pnpm build:contracts`) after changing one. tests/escrow.test.ts checks that what is kept is what the source gives.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const CONTRACTS = [
  { name: 'UtopiaEscrow', from: 'contracts', kept: 'contracts/UtopiaEscrow.json' },
  { name: 'MockToken', from: 'scripts/localchain/contracts', kept: 'scripts/localchain/MockToken.json' },
];

export interface Compiled { abi: unknown[]; bytecode: string }

/** Foundry's forge: next to anvil in ~/.foundry/bin, or on the PATH. */
export function forgeBin(): string {
  const home = `${process.env.HOME ?? ''}/.foundry/bin/forge`;
  return existsSync(home) ? home : 'forge';
}

export function compile(c: (typeof CONTRACTS)[number]): Compiled {
  const tmp = mkdtempSync(join(tmpdir(), 'utopia-contracts-'));
  try {
    execFileSync(forgeBin(), ['build', '--root', join(root, 'contracts'), '--contracts', join(root, c.from), '--out', join(tmp, 'out'), '--cache-path', join(tmp, 'cache'), '--skip', 'test', '--silent'], { stdio: ['ignore', 'ignore', 'inherit'] });
    const made = JSON.parse(readFileSync(join(tmp, 'out', `${c.name}.sol`, `${c.name}.json`), 'utf8')) as { abi: unknown[]; bytecode: { object: string } };
    return { abi: made.abi, bytecode: made.bytecode.object };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export const contracts = CONTRACTS.map((c) => ({ ...c, kept: join(root, c.kept) }));

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const c of contracts) {
    writeFileSync(c.kept, JSON.stringify(compile(c)) + '\n');
    console.log(`${c.name}: ${c.kept.slice(root.length)}`);
  }

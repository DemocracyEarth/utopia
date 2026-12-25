#!/usr/bin/env node
// utopia-wallet: runs the TypeScript CLI through tsx, so 0.1 needs no build step.
import { register } from 'tsx/esm/api';

register();
await import('../src/cli.ts');

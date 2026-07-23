#!/usr/bin/env node
import { register } from 'tsx/esm/api';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

register();
await import(join(dirname(fileURLToPath(import.meta.url)), '../src/index.tsx'));

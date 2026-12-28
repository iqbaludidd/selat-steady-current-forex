// Sandbox entrypoint: copy the bind receipt to /output. Nothing else is scored.
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('/output', { recursive: true });
copyFileSync('/bot/PREDICTED.json', '/output/PREDICTED.json');
console.log('PREDICTED.json copied to /output');

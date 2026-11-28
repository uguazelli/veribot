const { spawn } = require('node:child_process');

const commands = [
  ['npm', ['run', 'dev:api']],
  ['npm', ['run', 'dev:web']],
];
const children = commands.map(([command, args]) => spawn(command, args, { stdio: 'inherit' }));

function stop() { for (const child of children) child.kill('SIGTERM'); }

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) child.on('exit', code => { if (code && code !== 0) process.exitCode = code; stop(); });

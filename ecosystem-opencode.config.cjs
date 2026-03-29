module.exports = {
  apps: [{
    name: 'opencode-serve',
    script: 'opencode',
    args: 'serve --port 4096 --hostname 0.0.0.0',
    interpreter: 'none',
    env: {
      OPENCODE_SERVER_PASSWORD: 'molly2026',
    },
  }],
};

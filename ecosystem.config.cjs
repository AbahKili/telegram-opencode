module.exports = {
  apps: [{
    name: 'telegram-opencode',
    script: 'node',
    args: 'index.js',
    cwd: '/root/telegram-opencode',
    interpreter: 'none',
    env: {
      TELEGRAM_BOT_TOKEN: '8622268357:AAEOSOuTpuWTQBFLpDhkqy_4XnAdLK-q-3k',
      OPENCODE_API_URL: 'http://127.0.0.1:4096',
      OPENCODE_SERVER_PASSWORD: 'molly2026',
      GOOGLE_WORKSPACE_MASTER_KEY: 'YAAwBlLXMVMtknMXprA8jV9CgBeOUUmOoYvefD7zKdoX',
    },
  }],
};
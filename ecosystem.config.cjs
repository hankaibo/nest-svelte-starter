module.exports = {
  apps: [
    {
      name: 'nest-svelte-starter-api',
      cwd: __dirname,
      script: 'apps/api/dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};

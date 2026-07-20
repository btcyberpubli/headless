module.exports = {
  apps: [
    {
      name: 'clientify-headless-worker',
      script: 'src/index.js',
      cwd: '.',
      autorestart: true,
      watch: false,
      max_restarts: 10,
      restart_delay: 5000,
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};

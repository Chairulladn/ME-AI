module.exports = {
  apps: [
    {
      name: "ME-BOT",
      script: "index.js",
      cwd: __dirname,
      instances: 1,
      exec_mode: "fork",
      restart_delay: 3000,
      max_memory_restart: "512M",
      env: { NODE_ENV: "production" },
    },
  ],
};

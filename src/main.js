import { Game } from './core/Game.js';

async function bootstrap() {
  const fill = document.getElementById('loader-fill');
  const status = document.getElementById('loading-status');
  const splash = document.getElementById('loading-screen');

  try {
    const game = new Game();
    window.__GAME__ = game;
    await game.init((pct, msg) => {
      if (fill) fill.style.width = `${pct}%`;
      if (status) status.textContent = msg;
    });

    setTimeout(() => {
      splash?.classList.add('hidden');
    }, 250);
  } catch (err) {
    console.error('Failed to initialize Horizon Drive:', err);
    if (status) {
      status.style.color = '#ff4d5a';
      status.textContent = `Initialization error: ${err.message || err}`;
    }
  }
}

bootstrap();

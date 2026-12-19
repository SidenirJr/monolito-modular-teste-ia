import { createApplication } from './bootstrap/composition-root.ts';
import { loadConfigFromEnv } from './bootstrap/config.ts';

const config = loadConfigFromEnv();
const app = createApplication(config);

await app.start();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  app.logger.info(`Sinal ${signal} recebido; encerrando servidor...`);
  await app.stop();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

import path from 'node:path';
import { createApp } from './lib/app.js';

const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? path.join(import.meta.dirname, 'uploads'));

const server = await createApp({ uploadDir: UPLOAD_DIR });
server.listen(PORT, () => {
  console.log(`App listening on port ${PORT}`);
});

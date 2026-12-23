import { registerAs } from '@nestjs/config';
import { loadAppConfig } from './app.config.js';

export default registerAs('app', loadAppConfig);

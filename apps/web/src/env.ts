import { defineEnvVars } from '@sveltejs/kit/env';
import { resolveApiBase } from './lib/api/base';

export const variables = defineEnvVars({
	API_PROXY_TARGET: {
		schema: (value: string | undefined) => value?.trim() || 'http://localhost:4100'
	},
	PUBLIC_API_BASE: {
		public: true,
		schema: resolveApiBase
	}
});

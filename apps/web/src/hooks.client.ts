import type { HandleClientError } from '@sveltejs/kit/hooks';

/** Expected SvelteKit errors keep their user-facing message; unexpected client errors are logged and hidden. */
export const handleError: HandleClientError = ({ kind, error, event }) => {
	if (kind !== 'unknown') {
		return { message: error.message };
	}
	console.error('[web:client]', event.url.pathname, error);
	return { message: '页面加载失败，请稍后再试' };
};

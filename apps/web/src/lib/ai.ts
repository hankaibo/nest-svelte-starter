import type { UpsertAiFeatureInput } from '@starter/contracts';

/** Shows only the last four characters of a stored provider key; the plaintext key never leaves the API. */
export function maskApiKey(last4: string | null): string {
	return last4 ? `••••${last4}` : '未设置';
}

export function formatAiTimeout(ms: number): string {
	return ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`;
}

export function formatMaxOutputTokens(value: number | null): string {
	return value === null ? '模型默认' : String(value);
}

/** Empty input → null (model default); blank is rejected so a typo is not silently treated as "use default". */
export function parseOptionalPositiveInt(raw: string, max: number): number | null | undefined {
	const trimmed = raw.trim();
	if (trimmed === '') {
		return null;
	}
	if (!/^\d+$/.test(trimmed)) {
		return undefined;
	}
	const value = Number(trimmed);
	if (!Number.isSafeInteger(value) || value < 1 || value > max) {
		return undefined;
	}
	return value;
}

export type FeatureFormResult =
	{ ok: true; input: UpsertAiFeatureInput } | { ok: false; error: string };

export function buildAiFeatureInput(input: {
	code: string;
	providerId: string;
	model: string;
	maxOutputTokens: string;
	timeoutMs: string;
	enabled: boolean;
}): FeatureFormResult {
	const code = input.code.trim();
	const model = input.model.trim();
	if (!code) {
		return { ok: false, error: '请填写功能标识（如 receipt_parse）' };
	}
	if (!input.providerId) {
		return { ok: false, error: '请选择供应商' };
	}
	if (!model) {
		return { ok: false, error: '请填写模型名' };
	}
	const maxOutputTokens = parseOptionalPositiveInt(input.maxOutputTokens, 128_000);
	if (maxOutputTokens === undefined) {
		return { ok: false, error: '最大输出 Token 需为 1–128000 的整数，或留空使用模型默认值' };
	}
	const timeoutMs = parseOptionalPositiveInt(input.timeoutMs, 120_000);
	if (timeoutMs === undefined || timeoutMs === null) {
		return { ok: false, error: '超时需为 1–120000 毫秒的整数' };
	}
	return {
		ok: true,
		input: {
			providerId: input.providerId,
			model,
			maxOutputTokens,
			timeoutMs,
			enabled: input.enabled
		}
	};
}

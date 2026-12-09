export class HttpApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpApiError';
    this.status = status;
  }
}

export async function parseJsonSafe<T = Record<string, unknown>>(
  res: Response
): Promise<{ data: T | null; rawText: string }> {
  const rawText = await res.text();
  if (!rawText) {
    return { data: null, rawText: '' };
  }
  try {
    return { data: JSON.parse(rawText) as T, rawText };
  } catch {
    return { data: null, rawText };
  }
}

export function formatApiErrorMessage(
  status: number,
  data: { error?: string } | null,
  rawText: string,
  fallback: string
): string {
  if (data?.error) return data.error;
  const trimmed = rawText.trim();
  if (status === 429 || /rate\s*exceeded|too many requests/i.test(trimmed)) {
    return 'សំណើច្រើនពេក (Rate exceeded) — សូមរង់ចាំបន្តិច ហើយសាកល្បងម្ដងទៀត។';
  }
  if (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
    return `${fallback} (HTTP ${status})`;
  }
  if (trimmed && trimmed.length < 180) {
    return trimmed;
  }
  return `${fallback} (HTTP ${status})`;
}

export async function fetchJsonWithRetry<T = Record<string, unknown>>(
  input: RequestInfo | URL,
  init?: RequestInit & { maxRetries?: number; fallbackError?: string }
): Promise<T> {
  const maxRetries = init?.maxRetries ?? 2;
  const fallbackError = init?.fallbackError ?? 'ការតភ្ជាប់មានបញ្ហា។';
  const fetchInit: RequestInit = { ...init };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(input, fetchInit);
    const { data, rawText } = await parseJsonSafe<T & { error?: string }>(res);

    const isRateLimited =
      res.status === 429 ||
      res.status === 503 ||
      /rate\s*exceeded|too many requests/i.test(rawText);

    if (isRateLimited && attempt < maxRetries) {
      const delay = 1400 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
      continue;
    }

    if (!res.ok) {
      throw new HttpApiError(
        formatApiErrorMessage(res.status, data, rawText, fallbackError),
        res.status
      );
    }

    if (data === null) {
      throw new HttpApiError(
        formatApiErrorMessage(res.status, null, rawText, fallbackError),
        res.status
      );
    }

    return data;
  }

  throw new HttpApiError(fallbackError, 429);
}

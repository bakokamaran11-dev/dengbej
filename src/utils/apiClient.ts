export async function postJsonWithRetry<T = any>(
  url: string,
  payload: Record<string, unknown>,
  maxRetries = 2
): Promise<{ ok: boolean; status: number; data: T | null }> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      lastStatus = response.status;
      const data = (await response.json()) as T;
      if (response.ok || response.status < 500 || attempt === maxRetries) {
        return { ok: response.ok, status: response.status, data };
      }
    } catch {
      if (attempt === maxRetries) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
  }
  return {
    ok: false,
    status: lastStatus || 500,
    data: { error: 'پەیوەندی لەگەڵ Gemini سەرکەوتوو نەبوو.' } as T,
  };
}

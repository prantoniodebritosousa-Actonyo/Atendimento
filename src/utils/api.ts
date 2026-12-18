export async function safeFetchJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit & { timeoutMs?: number }
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const { timeoutMs = 45000, ...fetchInit } = init ?? {};
  const controller = new AbortController();
  const timer =
    timeoutMs > 0
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : undefined;

  let res: Response;
  let rawText = "";
  try {
    res = await fetch(input, {
      ...fetchInit,
      signal: fetchInit.signal ?? controller.signal,
    });
    rawText = await res.text();
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        ok: false,
        status: 504,
        data: {
          error:
            "A leitura demorou mais do que o esperado. Tente novamente ou use uma imagem menor.",
        } as T & { error?: string },
      };
    }
    return {
      ok: false,
      status: 0,
      data: {
        error: "Falha de conexão com o servidor. Verifique sua internet e tente novamente.",
      } as T & { error?: string },
    };
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }

  const trimmed = rawText.trim();

  if (!trimmed) {
    return {
      ok: false,
      status: res.status,
      data: { error: "O servidor não retornou resposta. Tente novamente." } as T & {
        error?: string;
      },
    };
  }

  if (trimmed.startsWith("<")) {
    return {
      ok: false,
      status: res.status,
      data: {
        error:
          "O servidor demorou para responder ou está reiniciando. Tente novamente em alguns segundos.",
      } as T & { error?: string },
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string };
    return { ok: res.ok, status: res.status, data: parsed };
  } catch {
    const fallbackError =
      res.status === 413
        ? "A imagem enviada ficou muito grande para o servidor. Tente enviar um print mais curto."
        : res.status === 404
          ? "Rota de API não encontrada no servidor (404). Verifique se o backend/Vercel API está implantado."
          : res.status >= 500
            ? `Erro interno no servidor (${res.status}). Verifique se GEMINI_API_KEY está configurada nas variáveis do servidor.`
            : "Resposta inválida recebida do servidor. Tente novamente.";
    return {
      ok: false,
      status: res.status,
      data: {
        error: fallbackError,
      } as T & { error?: string },
    };
  }
}

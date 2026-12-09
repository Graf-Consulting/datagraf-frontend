// Erros da API Datagraf (contrato, seção 4). Todo erro vem como { erro: { codigo, mensagem, ... } }.
// O front decide pelo `codigo`, nunca pelo texto, e mostra a `mensagem`, que já vem em português.
// Este é o único ponto que converte erro da API em mensagem e ação.

export interface ApiFieldError {
  campo?: string;
  linha?: number;
  coluna?: string;
  mensagem?: string;
  [key: string]: unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    message: string,
    public readonly campos: ApiFieldError[] = [],
    public readonly detalhes: unknown = null,
    public readonly requestId: string | null = null,
    public readonly retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Códigos gerados pelo próprio front (não vêm da API)
export const SEM_CONEXAO = "SEM_CONEXAO";
export const API_NAO_CONFIGURADA = "API_NAO_CONFIGURADA";

const MENSAGEM_GENERICA = "Algo deu errado do nosso lado. Tente de novo em alguns instantes.";

// Falha depois de reservar a cota: a API estorna, então o usuário não perde a simulação
const COM_ESTORNO = new Set(["FALHA_MOTOR", "INDISPONIVEL", "FILA_INDISPONIVEL", "TEMPO_ESGOTADO"]);

// Retry-After em segundos ou como data HTTP
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const s = Number(value);
  if (Number.isFinite(s)) return Math.max(0, s);
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.max(0, Math.ceil((t - now) / 1000));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Monta o ApiError a partir da resposta. Corpo fora do formato (ex.: erro do nginx) vira um erro
// genérico pelo status HTTP, sem expor o texto cru.
export async function errorFromResponse(res: Response, sentRequestId: string | null) {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // corpo vazio ou não JSON
  }
  const erro = isRecord(body) && isRecord(body.erro) ? body.erro : null;
  const requestId =
    (typeof erro?.request_id === "string" ? erro.request_id : null) ??
    res.headers.get("X-Request-Id") ??
    sentRequestId;
  const retryAfter = parseRetryAfter(res.headers.get("Retry-After"));

  if (erro && typeof erro.codigo === "string") {
    return new ApiError(
      res.status,
      erro.codigo,
      typeof erro.mensagem === "string" && erro.mensagem ? erro.mensagem : MENSAGEM_GENERICA,
      Array.isArray(erro.campos) ? (erro.campos as ApiFieldError[]) : [],
      erro.detalhes ?? null,
      requestId,
      retryAfter,
    );
  }
  const codigo =
    res.status === 401 ? "NAO_AUTENTICADO" : res.status >= 500 ? "INDISPONIVEL" : "ERRO_INTERNO";
  return new ApiError(res.status, codigo, MENSAGEM_GENERICA, [], null, requestId, retryAfter);
}

export function networkError(requestId: string | null) {
  return new ApiError(
    0,
    SEM_CONEXAO,
    "Não foi possível falar com o servidor. Confira sua conexão e tente de novo.",
    [],
    null,
    requestId,
  );
}

export type ApiErrorAction =
  | "login" // sessão não renovou: voltar para o login
  | "sair" // conta desativada: encerrar a sessão e mostrar a mensagem
  | "sem_acesso" // sem papel: tela de sem acesso
  | "campos" // validação: marcar os campos/linhas de `campos`
  | "mensagem"; // só mostrar a mensagem

export function actionFor(err: ApiError): ApiErrorAction {
  switch (err.codigo) {
    case "NAO_AUTENTICADO":
      return "login";
    case "CONTA_DESATIVADA":
      return "sair";
    case "SEM_PAPEL":
      return "sem_acesso";
    case "VALIDACAO":
    case "PLANILHA_INVALIDA":
      return "campos";
    default:
      return "mensagem";
  }
}

// Texto para o usuário. Falhas do servidor usam mensagem genérica (5xx nunca trazem detalhe útil);
// nas que estornam a cota, avisa que a simulação não foi descontada.
export function userMessage(err: ApiError): string {
  if (COM_ESTORNO.has(err.codigo)) {
    return "Não foi possível concluir a simulação agora. Ela não foi descontada da sua cota; tente de novo em alguns instantes.";
  }
  if (err.codigo === "ERRO_INTERNO") return MENSAGEM_GENERICA;
  return err.message;
}

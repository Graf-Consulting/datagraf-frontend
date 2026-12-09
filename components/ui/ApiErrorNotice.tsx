import { type ApiError, userMessage } from "@/lib/api/errors";
import { Notice } from "./Notice";

// Erro da API para o usuário: mensagem pronta e o código para repassar ao suporte (request_id).
export function ApiErrorNotice({
  error,
  children,
}: {
  error: ApiError;
  children?: React.ReactNode;
}) {
  return (
    <Notice tone="error">
      {userMessage(error)}
      {error.requestId && (
        <span className="mt-1 block text-xs text-fg-subtle">
          Código do erro: <span className="font-mono">{error.requestId}</span>
        </span>
      )}
      {children}
    </Notice>
  );
}

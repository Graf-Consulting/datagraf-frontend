// Mensagens do painel admin. A URL carrega só um código (?ok=role, ?erro=last_admin); o texto
// vem daqui. Assim ninguém monta um link com texto arbitrário exibido como se fosse do sistema,
// e erro cru do banco (constraint, SQL) nunca aparece na tela.

export const ADMIN_OK = {
  role: "Papel alterado. As sessões do usuário foram encerradas; o novo papel vale no próximo login.",
  plan_released: "Plano liberado. O ciclo anterior foi fechado e um novo começa hoje.",
  overrides: "Overrides salvos. Valem já no ciclo atual.",
  sessions: "Sessões encerradas. O token já emitido expira em até 15 minutos.",
  banned: "Usuário banido. O acesso cai em até 15 minutos.",
  plan_limits: "Limites do plano atualizados. Valem já no ciclo aberto de quem usa o plano.",
  unbanned: "Usuário reativado. Ele já pode entrar de novo, com o mesmo papel de antes.",
  contract_end: "Fim de contrato salvo. O ciclo e o saldo não mudaram.",
} as const;

export const ADMIN_ERRORS = {
  forbidden: "Ação permitida só para admin ativo.",
  not_found: "Usuário não encontrado ou ainda sem papel (precisa fazer o primeiro login).",
  invalid: "Parâmetro inválido.",
  invalid_user: "Usuário inválido.",
  invalid_role: "Papel inválido.",
  invalid_json: 'O JSON precisa ser um objeto, por exemplo {"simulacoes_por_mes": 100}.',
  last_admin: "Não é possível rebaixar ou banir o último admin ativo.",
  self_ban: "Um admin não pode banir a si mesmo.",
  clients_only: "Plano, overrides e fim de contrato só se aplicam a clientes.",
  contract_before_anchor: "O fim de contrato não pode ser anterior à âncora do ciclo atual.",
  plan_unavailable: "O plano não existe ou está inativo.",
  confirm_ban: "Digite BANIR para confirmar.",
  ban_auth_failed:
    "O usuário foi desativado no banco, mas o ban no Auth falhou. Ele já não recebe token novo; tente banir de novo.",
  unban_auth_failed:
    "O usuário foi reativado no banco, mas o Auth ainda bloqueia o login. Tente reativar de novo.",
  load_failed:
    "Não foi possível carregar os dados. Tente de novo; o detalhe fica no log do servidor.",
  unexpected:
    "Não foi possível concluir a ação. Tente de novo; se persistir, veja o log do servidor.",
} as const;

export type AdminOkCode = keyof typeof ADMIN_OK;
export type AdminErrorCode = keyof typeof ADMIN_ERRORS;

// Traduz o erro de uma RPC admin_* para um código conhecido. As mensagens P0001 testadas aqui
// são as das funções em supabase/migrations/*_admin_layer.sql.
export function adminErrorCode(error: { code?: string; message?: string }): AdminErrorCode {
  const msg = error.message ?? "";
  // Mensagens específicas antes dos códigos genéricos (ex.: "não é cliente" vem como P0002)
  if (msg.includes("último admin")) return "last_admin";
  if (msg.includes("banir a si mesmo")) return "self_ban";
  if (/só se aplicam a clientes|não é cliente|cliente sem plano/.test(msg)) return "clients_only";
  if (msg.includes("anterior à âncora")) return "contract_before_anchor";
  if (error.code === "42501") return "forbidden";
  if (error.code === "P0002") return "not_found";
  if (error.code === "22023") return "invalid";
  if (/^plano .* não existe/.test(msg)) return "plan_unavailable";
  if (msg.includes("deve ser um objeto JSON")) return "invalid_json";
  console.error("[admin] erro não mapeado", error);
  return "unexpected";
}

export type Feedback = { tone: "success" | "error"; text: string };

// Lê ?ok= / ?erro= e devolve só mensagens conhecidas; código desconhecido é ignorado.
export function feedbackFrom(params: { ok?: string; erro?: string }): Feedback | null {
  // Object.hasOwn, e não `in`: "toString" e afins não podem virar mensagem
  if (params.erro && Object.hasOwn(ADMIN_ERRORS, params.erro)) {
    return { tone: "error", text: ADMIN_ERRORS[params.erro as AdminErrorCode] };
  }
  if (params.ok && Object.hasOwn(ADMIN_OK, params.ok)) {
    return { tone: "success", text: ADMIN_OK[params.ok as AdminOkCode] };
  }
  return null;
}

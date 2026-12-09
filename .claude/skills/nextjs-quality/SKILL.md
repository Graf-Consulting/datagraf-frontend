---
name: nextjs-quality
description: Padrões de qualidade do frontend do Nativ (Next.js 16 App Router, React 19, Supabase, API Datagraf). Use ao criar ou alterar páginas, rotas, layouts, componentes, server actions ou chamadas de dados, e ao revisar um diff antes de commit ou PR.
---

# Qualidade no frontend do Nativ

Complementa o [CLAUDE.md](../../../CLAUDE.md), que tem as regras curtas e sempre valem. Aqui está o
checklist para quem cria ou revisa código. Em caso de conflito, vale o CLAUDE.md.

## 1. Antes de escrever

- Procure um padrão existente e siga-o. Página nova parecida com outra começa copiando a estrutura
  dela, não do zero.
- Next.js 16 é recente: confira a API em `node_modules/next/dist/docs/` antes de usar algo de que
  não tem certeza (o proxy é `proxy.ts`, `priority` em imagem está depreciado, `params` e
  `searchParams` são `Promise` e precisam de `await`).
- Mudança grande (tela nova, integração): diga o plano antes de implementar.

## 2. Página ou rota nova

- [ ] **Guarda no servidor, no topo da página:**
  - logado: `await requireAuth()` e o prefixo em `PROTECTED_PREFIXES` (`lib/supabase/proxy.ts`);
  - ferramenta com contrato: `await requireToolAccess(acao, modo?)` (`lib/entitlements.ts`);
  - admin: `await requireAdmin()`, na página **e** em cada server action.
  - Quem não pode ver recebe 404 (`notFound()`), não uma mensagem de "sem permissão".
- [ ] **Título da página:** `export const metadata = { title: "..." }` (ou `generateMetadata` se
      depender de dados). Não escreva `<title>` no JSX.
- [ ] **Estados de carregamento e erro:** segmento que busca dados tem `loading.tsx` (ou herda um
      adequado) e `error.tsx` com mensagem amigável e botão de tentar de novo.
- [ ] **Item de menu:** em `lib/nav-items.ts` (campo `tool` se depende de contrato, `adminOnly` se
      for de admin). Link interno sem barra no final; item ativo com `isActivePath()`.
- [ ] Rota pública só se for intencional (`/analises` e `/insights` são públicas de propósito).

## 3. Server × client

- Componente é **Server Component por padrão**. `"use client"` só no componente folha que precisa de
  estado, efeito, evento ou API do navegador. A página busca os dados no servidor e passa por props.
- Não transforme uma página em client só para buscar dados.
- Código que só pode rodar no servidor (secret key, leitura de dados de admin) importa
  `"server-only"`.
- `useAuth()` é só para exibir (header, sidebar). Autorização acontece no servidor.

## 4. Dados

- **Supabase:** as tabelas de `public` não são legíveis do cliente. Leitura e escrita só pelas RPCs
  (`admin_*`, `my_effective_limits` etc.). Escrita de papel, plano e cota só pelas funções `admin_*`,
  nunca `update` direto.
- **No servidor, `getClaims()`; nunca `getSession()`.** No `updateSession`, nada entre
  `createServerClient` e `getClaims()`.
- **Nunca calcule limite ou cota no front.** O número vem pronto do banco ou da API.
- **API Datagraf:** só pelo cliente `api` de `lib/api` (token, renovação, `X-Request-Id`, erros).
  Nunca monte `fetch` para a API na tela.
  - Decida pelo `erro.codigo` (`actionFor`), nunca pelo texto. Mostre com `userMessage` ou
    `<ApiErrorNotice>`, que exibe o `request_id` como código do erro.
  - Ação que consome cota manda `Idempotency-Key`: um UUID novo por clique, o mesmo nas repetições.
  - Ignore campos desconhecidos na resposta; campo sem valor vem `null`.
- **Server actions:** validam a entrada no servidor, revalidam a guarda, devolvem só **códigos** na
  URL (`?ok=`/`?erro=`) e o texto vem de um mapa no servidor (veja `lib/admin-feedback.ts`). Nunca
  mostre texto livre vindo da URL nem erro cru do banco.
- Variável de ambiente com segredo nunca tem prefixo `NEXT_PUBLIC_`. O repositório é público.

## 5. Interface

- **Reaproveite `components/ui` antes de criar:** `PageHero`, `SectionCard`, `StatCard`, `Badge`,
  `Notice`, `UsageBar`, `Select`, `LinkCard`, `ApiErrorNotice` e as classes de `form-styles.ts`.
  Componente novo só quando nenhum serve; se nascer numa tela e servir para outras, mova para
  `components/ui`.
- **Cores só por tokens semânticos** (`bg-surface`, `text-fg-muted`, `border-overlay/[0.06]`,
  `text-accent-fg`, `bg-danger/10`...). Nunca hex, nunca `dark:`. Cor nova = token nos dois temas em
  `app/globals.css`. `text-white` só sobre fundo de acento.
- **Imagens com `next/image`**, import estático quando der; `sizes` se não ocupa a tela toda;
  `fetchPriority="high"` na imagem principal.
- **Acessibilidade:** todo campo tem rótulo; botão de ícone tem `aria-label`; foco visível; aviso de
  erro com `role="alert"` (o `Notice` já faz); nada que dependa só de cor.
- **Sem layout pulando:** placeholder com a altura do conteúdo enquanto carrega; se já se sabe no
  servidor que algo não vai aparecer, não renderize o placeholder.
- Textos da interface em português, sem inventar dados de contato (o e-mail da página Help ainda
  não foi definido).

## 6. Testes

- Ficam em `test/`, espelhando as pastas do código (`test/api/` testa `lib/api/`), e rodam com
  `npm test` (Vitest).
- Obrigatórios para lógica de integração e regras (cliente da API, tratamento de erros, parsing,
  cálculos de data). Migração de feature grande vem com testes.
- Teste não depende de rede nem de Supabase real: injete `fetch` e autenticação.

## 7. Verificação antes de dizer que está pronto

```bash
npm run lint && npm run format:check && npx tsc --noEmit --incremental false && npm test && npm run build
```

(`npm test` só se o script existir no `package.json`.) Informe o resultado real. O fluxo logado não
pode ser testado sem conta OAuth: diga explicitamente o que não foi testado e o que a pessoa precisa
conferir.

## 8. Revisão de um diff

Percorra as seções 2 a 6 contra o que mudou e aponte, por arquivo e linha:

1. guarda ausente ou só no cliente; ação de admin sem `requireAdmin()`;
2. segredo ou dado sensível indo para o navegador ou para a URL;
3. `getSession()` no servidor, `fetch` direto para a API, decisão pelo texto do erro;
4. limite calculado no front;
5. cor em hex, `dark:`, `<img>`, `"use client"` desnecessário;
6. página sem título, segmento com dados sem `error.tsx`;
7. componente duplicado que já existe em `components/ui`;
8. lógica nova sem teste.

Para bugs em geral, use também `/code-review`; para simplificação, `/simplify`.

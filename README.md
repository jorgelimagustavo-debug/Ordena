# ORDENA®

SaaS multi-tenant para restaurantes e deliveries: loja pública com pedido pelo WhatsApp, painéis por função,
CRM, entregas, financeiro e painel MASTER com planos versionados.

**Stack:** React 19 · TypeScript · Vite · Tailwind 4 · Supabase (Postgres + RLS, Auth, Storage, Realtime, Edge Functions) · Vercel.

```bash
cp .env.example .env.local   # preencha URL e chave publicável do Supabase
```
```bash
npm install && npm run dev
```

| Documento | Conteúdo |
|---|---|
| [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) | Fases, princípios e riscos |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Camadas, perfis, rotas, decisões |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Tabelas, gatilhos e RPCs |
| [docs/PLANS_ENGINE.md](docs/PLANS_ENGINE.md) | Motor de planos, limites, ciclo da assinatura, simulador |
| [docs/SECURITY.md](docs/SECURITY.md) | RLS, LGPD, segredos, cobrança |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Mercado Pago, WhatsApp, estado de cada integração |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Passo a passo Supabase + Vercel |
| [docs/PROGRESS.md](docs/PROGRESS.md) | O que está verificado e o que falta |

# Arquitetura da `admin-api`

A Admin API é a parte do RouteBastion responsável por gerenciar dados internos utilizados pelo motor de corretagem.

Os dados gerenciados pela Admin API incluem:
- Configurações
- Provedores de nuvem, seus métodos de acesso, limitações e funcionalidades disponíveis
- Clientes, suas chaves de API e veículos a serem utilizados em rotas a serem otimizadas

Além disso, essa API também fornece relatórios relacionados a dados históricos de otimizações previamente realizadas através do RouteBastion.

## Tech Stack
- Node.js v26.5
- TypeScript
- NestJS 12 (Fastify) + Drizzle ORM
- Zod 4 (schemas compilados com `z.compile`), validados pelo Standard Schema nativo do Nest
- Vitest + SuperTest + TestContainers

## Estrutura de Pastas

```
.
├── @types // Diretório de tipos TS compartilhados
├── modules // Aqui ficam os módulos da aplicação
└── shared // Código reutilizável entre todos os módulos
```

## Arquiteura

Seguimos a arquitetura de monolito modular. Dentro de `modules`, vivem os diferentes contextos de negócio que a Admin API lida:
- `admins`: Gerência de acessos a interface web do Admin API
- `api-keys`: Gerência de chaves de API utilizadas pelos clientes do RouteBastion
- `config`: Configurações da Admin API (Swagger, env. e outros)
- `customers`: Gerência de clientes do RouteBastion
- `infra`: Configurações de infraestrutura utilizada pela Admin API (conexão com cache, conexão com banco de dados, módulo HTTP, módulo gRPC e outros)

### Arquitetura de um módulo

Optamos por uma arquitetura mais simples porém com as respectivas responsabilisdades separadas:

```
- @types/index.ts // Índice de tipos do módulo
- inputs // DTOs de input de dados com Zod, 1 por arquivo
- outputs // DTOs de output de dados com Zod, 1 por arquivo
- module-name.controller.ts // Controlador NestJS
- module-name.module.ts // Módulo NestJS
- module-name.repository.ts // Repositório abstrato
- module-name.service.ts // Serviço com regras de negócio do módulo
```

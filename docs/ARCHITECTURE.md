# Arquitetura do monorepo RouteBastion

O projeto RouteBastion está arquitetado como um monorepo monolítico, contendo todas as aplicações necessárias para rodar o projeto inteiro.

As aplicações ficam na pasta `/apps`, sendo elas:
- `admin-api`: API administrativa do RouteBastion
- `admin-ui`: Interface Web que é usada para simplificar o uso das funcionalidades da `admin-api`
- `broker`: Motor de corretagem de provedores de APIs para otimização de rotas (que solucionam o Problema de Roteamento de Veículos (PRV))
- `packages`: Pacotes compartilhados entre os diferentes projetos (tipos TypeScript, definições Proto...)

## Tech Stack
Em cada um dos projetos está descrita tech stack, porém, algumas tecnolgias mais gerais incluem:
- `admin-ui`: TypeScript, Vue 3 + Pinia + Vue Router, PrimeVue (incl. Themes, Forms, Icons), TailwindCSS, ky, Zod, VueUse, Vitest
- `broker`: Go v1.26, Gin Gonic, sqlc
- Linters/Formatadores: Biome.js (TS), gofmt (Go)
- Gerenciador de Versões: Mise
- Outros: Docker + Docker Compose, Python v3.13

### Quanto a versões de ferramental

Tentamos manter sempre o nosso ferramental na versão mais recente _stable_ (no caso do Node.js, _LTS_), tanto pacotes quanto versões de linguagens e infraestrutura.

## Infraestrutura

O RouteBastion se utiliza de um banco de dados central PostgreSQL, que é utilizado por todas as aplicações back-end como fonte de dados.
A escolha de um só BD se deu como forma de evitar round-trips de rede desnecessários em uma eventual comunicação entre serviços.

Caso comunicação síncrona entre serviços seja necessária, gRPC deve ser utilizado.

Utilizamos Redis como forma de cachear dados críticos necessários para que o motor de corretagem possa realizar suas operações.

Essa utilização fora do padrão da indústria se dá pela peculiaridade da operação do RouteBastion:
- Broker precisa de dados para calcular melhor API disponível
- Admin API popula o cache e o mantém atualizado
- Broker consulta dados do cache ao invés do BD para realizar sua operação

## Diagrama Entidade-Relacionamento

![Diagrama Entidade-Relacionamento](images/ERD.png)

- Link para documentação no dbdiagram: https://dbdocs.io/pietro.developer/RouteBastionDB
- Senha: Consultar com membro do projeto

> **⚠️ ERD desatualizado (2026-08-17):** a feature `cloud-providers-crud` substituiu o enum PG `communication_method` por uma tabela de lookup `communication_methods` (ids não incrementais, seedados explicitamente) e adicionou o índice único parcial `providers_name_unique`. Nem a imagem acima nem o dbdiagram.io foram atualizados ainda — ação manual pendente fora deste repositório. Ver `.notebook/domain-model.md` para o estado real do schema.

### Quanto a alterações na estrutura dos dados

Alterações na estrutura dos dados devem ser feitas através de _migrations_ na `admin-api`.

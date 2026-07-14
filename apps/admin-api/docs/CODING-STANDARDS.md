# Coding Guidelines da Admin API

## Arquivos nomeados com snake-case

Arquivos devem ser nomeados com `snake-case`, como por exemplo: `some-cool-thing.ts`

## Arquivos sufixados com seu papel

Arquivos de módulo (`module`), controlador (`controller`), serviço (`service`) e repositório (`repository`) devem ser sufixados com o que representam como forma de seguir o padrão adotado no NestJS.

Exemplo: `admins.controller.ts`

## Erros como valor

Não consideramos uma boa prática disparar exceções. Preferimos que os métodos de classe retornem, sempre que possível, uma tupla [`Result`](apps/admin-api/src/@types/result.ts).

A única exceção a essa regra é o disparo de exceções HTTP do NestJS nas Controllers. Nesse caso, é recomendado que o seja feito para nos aproveitarmos do mecanismo de retorno de respostas do Nest.

## Documentação via Swagger

- Cada módulo deve ter sua própria tag declarada via decorador `ApiTags` de `@nestjs/swagger`
- Todos  os retornos **explícitos** (isto é, feitos explicitamente na lógica do controlador) devem ser declarados utilizando os decoradores de `@nestjs/swagger`

## Preferir Optional Chaining ao invés de checks com `&&`

Preferir utilizar Optional Chaining ao invés de checar se uma variável existe com `&&`. Exemplo:

BOM:
```ts
if (something?.somewhat) { ... }
if (something?.someFunction?.()) { ... }
if (something?.['someKeyIDontKnowIfItExists']) { ... }
```

RUIM:
```ts
if (something && something.somewhat) { ... }
if (something && something.someFunction()) { ... }
if (something && something['someKeyIDontKnowIfItExists']) { ... }
```

## SEMPRE use comparações estritas

SEMPRE utilizar operadores de comparação estrita:

BOM:
```ts
if (something === somewhat) { ... }
if (something !== somewhat) { ... }
```

RUIM:
```ts
if (something == somewhat) { ... }
if (something != somewhat) { ... }
```

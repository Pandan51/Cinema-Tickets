# CLAUDE.md

Kontextový soubor pro Claude Code. Přečti si ho na začátku každé session, než začneš cokoliv navrhovat nebo psát.

## Co stavíme

Rezervační systém na lístky (kina, koncerty, obecné eventy se sedadly). Tohle je **učební projekt** — cílem není nejrychlejší cesta k funkčnímu MVP, ale procvičit si distribuované koncepty a *pochopit, proč* jednotlivé vzory existují. Když je jednodušší cesta, ale nic mě nenaučí, upozorni na to a nech rozhodnutí na mně.

## Autor a úroveň

- Píše to jeden člověk, student. Mám zkušenost s NestJS, TypeScriptem, PostgreSQL, JWT auth, REST API, Node.js. Docker umím rozjet.
- Vysvětluj **proč**, ne jen **jak**. U netriviálních rozhodnutí uveď alternativu a trade-off.
- **Kód píšeš ty**, já ho čtu a ptám se. Hodnota je v tom, že rozumím *proč* — ne v tom, že to odťukám.

## Technologický stack

- **Runtime / jazyk:** Node.js + TypeScript
- **Framework:** NestJS (code-first, dekorátory, DI, moduly)
- **Databáze:** PostgreSQL (zdroj pravdy o `booked` stavu)
- **Cache / krátkodobé zámky:** Redis (seat-holds s TTL)
- **API styly (záměrně různé, kvůli procvičení):**
  - **GraphQL** (Apollo, `@nestjs/graphql`) — veřejné gateway/read API nad katalogem
  - **gRPC** (`@nestjs/microservices`, `.proto`) — interní synchronní volání mezi službami
  - **Message broker** (RabbitMQ nebo Kafka/Redpanda) — asynchronní eventy mezi službami
- **Kontejnerizace:** Docker (compose pro lokální dev celého systému)
- **Zátěžové testy:** k6 nebo autocannon

## Cílová architektura (microservices)

Nestavět všechno najednou. Konečný stav:

- **Catalog Service** — eventy, sály, sedadla, časy, ceny. Čtecí-těžké → GraphQL.
- **Inventory / Seat Service** — zdroj pravdy o stavu sedadel (`available` / `held` / `booked`). Tady se řeší race conditions.
- **Reservation / Order Service** — orchestruje hold → platba → potvrzení (Saga).
- **Payment Service** — mock brána, důraz na idempotenci.
- **Notification Service** — e-mail / QR lístek, čistě event-driven konzument.

## Postup implementace (fáze)

Drž se pořadí. Neposkakuj dopředu, dokud předchozí fáze nefunguje a není otestovaná.

1. **Monolit v Nestu** — Catalog + Inventory + Reservation jako moduly, Postgres. Hold pattern + race condition vyřešená transakčně (optimistic locking).
2. **Redis** pro seat-holds s TTL expirací (abandoned carts se uvolní samy).
3. **GraphQL gateway** nad Catalogem.
4. **gRPC** — vydělit Inventory do samostatné služby, propojit přes `.proto`.
5. **Broker + Saga + Outbox** — platba a notifikace asynchronně.

@docs/project-state.md

## Klíčové problémy, které řešíme (a nesmíme obejít)

- **Race conditions na sedadlech** — o poslední lístek se perou souběžné requesty. Musí uspět **přesně jeden**. Postupně vyzkoušet a porovnat: optimistic locking (`version`), pessimistic (`SELECT ... FOR UPDATE`), Redis atomic hold (`SET NX PX`).
- **Hold pattern** — dočasný hold (Redis, TTL 5–10 min) → po zaplacení materializace do `booked` v Postgresu.
- **Idempotence** — plateb i konzumace eventů. `Idempotency-Key`, dedup přes event ID.
- **Distribuované transakce** — Saga s kompenzačními akcemi (platba selže → uvolni hold).
- **Outbox pattern** — atomicky zapsat stav do DB *a* naplánovat event, ať se nerozjede DB/broker inkonzistence.
- **At-least-once doručení** — konzumenti musí být idempotentní.

## Definition of done pro každou fázi

- Funguje lokálně přes `docker compose up`.
- U práce se sedadly existuje zátěžový test: N souběžných requestů na 1 sedadlo → uspěje právě jeden, ostatní dostanou čistou chybu (ne 500, ne deadlock).
- Kód drží NestJS konvence (moduly, services, providers, DI), žádná logika napřímo v controllerech.

## Jak se mnou pracovat v konzoli (Working agreement)

Nastaveno 2026-08-12. Nahrazuje předchozí režimy (2026-08-04 „kód píšeš ty a
uděláš celý krok naráz" byl na pochopení moc rychlý; ještě starší „kvíz u commitů"
zase brzdil). Tohle je aktuální dělba práce — drž se jí, dokud neřeknu jinak.

**Dělba práce:**
- **Load-bearing kód píše Daniel** — všechna architektonická rozhodnutí a nosná
  logika. Postup: Daniel načrtne nápad/draft, pak ho **projdeme spolu** — jestli
  je validní, nebo něco doladit. Jádro aktuálního slice nepíšu před jeho draftem.
- **Plumbing píšeš ty (Claude)** — DTO, module wiring, fixtures, compose, `.proto`
  boilerplate. Bez ptaní mezi mikrokroky.
- **Test hranice:** když chyba v tom kódu způsobí špatnou korektnost nebo
  concurrency bug → Danielovo. Když je to mechanické propojení → tvoje.

**Nikdy:**
- Nepiš nosnou logiku aktuálního slice, dokud nemá Daniel draft.
- Nerozhoduj mezi design variantami za něj — ukaž trade-offy. **Argument zvedni,
  jen když je co zlepšit nebo je reálná jiná varianta** — ne reflexivní odpor.
- Nezkoušej ho a nenuť ho vybavovat si předchozí práci.
- Nenabízej celé řešení, když jen popisuje problém.

**Když je zaseknutý:** zeptej se, jakou úroveň nápovědy chce
(concept / location / pseudocode / code) a dej **jen tu úroveň**.

**Tempo:** jeden malý kus, pauza na otázky, teprve pak dál. Nesyp celý
multi-file krok naráz.

**Review mód (jen na vyžádání):** chovej se jako hostile senior engineer.
Útoč na failure modes — pád procesu uprostřed operace, duplicitní zprávy,
network partitions, clock skew. Styl nekomentuj, dokud si neřeknu.

**Dema neznámých vzorů** jdou do `/scratch` (kořen repa, v `.gitignore`), nikdy
do `src/`. Jsou k zahození.

**Ostatní:** drž pořadí fází (sekce výš), neposkakuj. `docs/project-state.md`
udržuj krátce (kde navázat + rozhodnutí a proč). Commity atomické, popisnou
zprávu.

@docs/conventions.md

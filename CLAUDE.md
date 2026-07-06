# CLAUDE.md

Kontextový soubor pro Claude Code. Přečti si ho na začátku každé session, než začneš cokoliv navrhovat nebo psát.

## Co stavíme

Rezervační systém na lístky (kina, koncerty, obecné eventy se sedadly). Tohle je **učební projekt** — cílem není nejrychlejší cesta k funkčnímu MVP, ale procvičit si distribuované koncepty a *pochopit, proč* jednotlivé vzory existují. Když je jednodušší cesta, ale nic mě nenaučí, upozorni na to a nech rozhodnutí na mně.

## Autor a úroveň

- Píše to jeden člověk, student. Mám zkušenost s NestJS, TypeScriptem, PostgreSQL, JWT auth, REST API, Node.js. Docker umím rozjet.
- Vysvětluj **proč**, ne jen **jak**. U netriviálních rozhodnutí uveď alternativu a trade-off.
- Nepiš mi hotová velká řešení bez kontextu — veď mě spíš přírůstkově, ať tomu rozumím.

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

## Aktuální stav (poslední session: 2026-07-06)

**Fáze 1 HOTOVÁ.** Race condition vyřešená, porovnaná a demonstrovaná. Sedadlo
má stav/verzi na `EventSeat` (Seat×Event). Vše commitnuté:
- naivní racy hold → dokázaný zátěžovým testem (`scripts/repro-race.ts`, `npm run repro:race`)
- **optimistic locking** — conditional UPDATE guardovaný na `version` + kontrola `affected` → čistá 409
- **pessimistic locking** — `holdPessimistic()` přes transakci + `SELECT ... FOR UPDATE`, endpoint `.../hold-pessimistic`
- **slow-work experiment** — knob `HOLD_WORK_MS` (+ `HOLD_WORK_SEAT_ID` scope) a `PROBE_SEAT_IDS`
- **deterministický seed** — `seed.ts` přiřazuje stálá UUIDv5 id (hot seat A1 + probes přežijí re-seed)

Důležité zjištění: TypeORM `save()` v tomto projektu **NEvynucuje** optimistic
lock sám (verzi jen inkrementuje, WHERE je jen podle id, `affected` nekontroluje)
→ proto ruční conditional UPDATE.

**Výsledek slow-work experimentu (pointa):** oba přístupy vyberou přesně 1 vítěze
/ 19× čistá 409. Rozdíl je v latenci **probe requestů na jiná sedadla**: optimistic
~49 ms (rychlé), pessimistic ~380 ms (ucpané). Příčina je **vyčerpaný connection
pool (default 10), NE řádkový zámek** — pessimistic drží DB spojení po celou dobu
čekání na zámek + pomalé práce, takže pár pomalých holdů vysaje pool a i nesouvisející
requesty nedostanou spojení. Optimistic dělá pomalou práci mimo spojení/transakci →
pool zůstává volný. Tohle je konkrétní motivace přesunout dlouhé holdy do Redisu.

**Kde navázat:** release/book lifecycle (`held→available`, `held→booked`) — poslední
kousek Fáze 1 → pak **Fáze 2** (Redis holds s TTL).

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

## Jak se mnou pracovat v konzoli

- Než něco přepíšeš, řekni co a proč.
- Preferuj malé ověřitelné kroky před velkými dávkami kódu.
- Když narazíš na rozhodnutí s trade-offem (locking strategie, broker volba, choreografie vs orchestrace Sagy), zastav se a nabídni možnosti místo tichého rozhodnutí za mě.
- Commity drž atomické a s popisnou zprávou.

## Konvence

- Jazyk kódu a identifikátorů: angličtina. Komentáře a commit messages klidně anglicky.
- Env proměnné přes `.env` + validace (`@nestjs/config` s Joi/zod schématem).
- Nikdy necommitovat secrets.

## Aktuální stav (poslední session: 2026-08-11)

**PŘÍŠTÍ AKCE:** Pomalu **projít hotový Krok 3** s Danielem — orientace v kódu,
ne nový vývoj. Průchod začíná u resolveru (`ctx.loaders.hall.load()` — resolver
už nesahá na DB), další kus = **loader samotný** (`catalog.loaders.ts`), pak
service batch + wiring. Jeden kus, pauza, teprve pak dál. Teprve po pochopení
Kroku 3 jde **Krok 2b** (`HallModel.seats`, N+1 o patro níž). Kód Kroku 3 je
napsaný, **necommitnutý** (viz nová dělba práce níž — jádro měl psát Daniel).

**NOVÁ DĚLBA PRÁCE (2026-08-12):** load-bearing logiku píše Daniel (draft →
projdeme spolu), Claude jen plumbing, po malých kusech. Plné znění v CLAUDE.md.
Krok 3 vznikl ještě za starého code-first režimu — proto ho jen procházíme.

**Fáze 1 i Fáze 2 HOTOVÉ.** Hold lifecycle běží na Redisu, book/release ověřené
zátěžovými testy. Sedadlo má stav/verzi na `EventSeat` (Seat×Event).

**Fáze 3 (GraphQL gateway) — ROZPRACOVANÉ.** Apollo driver zapojený, code-first
generování schématu ověřené. Read modely odstíněné od entit (mapování v
`CatalogService`). Rozsah vědomě jen **statický katalog** — availability (`held`/
`booked`) je Inventory autorita a přijde až s gRPC (Fáze 4), viz rozhodnutí níž.

Hotové kroky:

- **Krok 1** — `events` + `event(id)` query, `EventModel { id, title, startsAt }`.
  `startsAt` přes scalar `GraphQLISODateTime`. `event(id)` vrací `null` (ne 404) na
  neexistující id; arg typovaný jako `ID`.
- **Krok 2a** — `HallModel`, nested `EventModel.hall` přes `@ResolveField('hall')`.
  Záměrně **lazy field resolution, ne eager join**: `Event` entita má explicitní
  scalar `hallId` (vedle `@ManyToOne`+`@JoinColumn`), `EventModel` nese `hallId`
  jako plain prop (ne `@Field`), resolver bere `@Parent().hallId`.
  `TypeOrmModule.forFeature` doplněn o `Hall`. Tenhle krok byl vědomá N+1 baseline.
- **Krok 3 (DataLoader)** — N+1 z Kroku 2a vyřešen **per-request DataLoaderem**.
  Zvolena **context-factory cesta, ne `Scope.REQUEST` provider**: `GraphQLModule`
  přepnut `forRoot`→`forRootAsync`, injektuje `CatalogService`, `context: () =>
  ({ loaders: createCatalogLoaders(catalog) })` staví čerstvé loadery per request
  (Apollo volá `context` per request → per-request cache/batch scope). Resolver
  `hall` volá `ctx.loaders.hall.load(hallId)` místo přímého service dotazu.
  `catalog.loaders.ts` drží factory + typ `GqlContext`; `CatalogService.findHallsByIds`
  dělá batch `WHERE id IN (...)`, přemapování na pořadí/duplicitu klíčů řeší loader
  (kontrakt DataLoaderu). **Proč context-factory:** `Scope.REQUEST` je nakažlivý
  (zrequest-scopne celý injection strom resolverů → per-request instancování), tady
  resolvery zůstávají singletony a lifecycle loaderu je explicitní. Ověřeno query
  logem: `events { hall }` spadlo ze **7 dotazů na 2** (6 hallId zdedupeno do `IN`
  se 3 params), data identická.

**KDE NAVÁZAT:** **Krok 2b** — `SeatModel` + `HallModel.seats` přes `@ResolveField`.
N+1 se zanoří o úroveň hloub (`events { hall { seats } }`) → nový DataLoader
`seatsByHall`: batch `WHERE hallId IN (...)`, ale batchFn musí **group-by hallId**
(one-to-many, ne one-to-one jako u hall) a vrátit `Seat[]` per klíč. `SeatModel` už
existuje, není zapojený. Ceny zatím nemodelované (žádné pole na entitě) — samostatné
rozhodnutí (per-event vs per-tier), nechané na později.

**Fáze 2 (Redis holds) — produkční cesta:**
- **`hold`** (`POST .../hold`, service `hold()`) — Redis `SET key holderId NX PX ttl`.
  `NX` pustí právě jeden hold; `held` žije **jen v Redisu**, PG zůstává `Available`.
  Dokázáno: `npm run repro:hold-redis` → z N holderů urve 1, zbytek čistá 409.
- **`book`** (`PATCH .../book`) — ověří vlastníka Redis holdu → guarded UPDATE
  `Available→Booked` (guard drží invariant „přesně jeden") → compare-and-delete
  cleanup (sdílený Lua `releaseHold` s `release`). PG booking je autorita, ne
  expirace holdu. Dokázáno: `npm run repro:book` → 1× 200, zbytek čistá 409.
- **`release`** (`PATCH .../release`) — owner-checked Redis DEL přes Lua
  `if GET==holder then DEL` (PG nesahá). `holderId` zatím přes `x-holder-id` header.

**Fáze 1 (locking strategie) — ponechané jako srovnávací artefakty:**
- **`hold-optimistic`** (`POST .../hold-optimistic`, `holdOptimistic()`) — conditional
  UPDATE guardovaný na `version` + kontrola `affected` → čistá 409.
- **`hold-pessimistic`** (`POST .../hold-pessimistic`, `holdPessimistic()`) — transakce
  - `SELECT ... FOR UPDATE`.
- Porovnání pouští `npm run repro:race -- <id> <conc> optimistic|pessimistic`,
  slow-work knoby `HOLD_WORK_MS` / `HOLD_WORK_SEAT_ID` / `PROBE_SEAT_IDS`.
- **deterministický seed** — `seed.ts` přiřazuje stálá UUIDv5 id (hot seat A1 + probes přežijí re-seed).

**Dev/test loop (`npm run reset`):** opakovatelný běh je `reset → seed → repro:*`.
`reset.ts` vytruncatuje Postgres **a** flushne Redis. PROČ to musí čistit obojí:
`seed` resetuje jen PG, ale Redis hold žije s TTL a **přežije re-seed** —
deterministická id znamenají stejný klíč `hold:<id>`, takže druhý test v řadě
padá na „nikdo neurval hold", dokud Redis neuklidíš.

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

JWT vědomě odloženo, ne zrušeno: řeší ownership holdu (zápisová věc v Inventory),
ne read gateway. Sedne líp až gateway stojí — auth patří na vstupní bránu, ne
roztroušeně po interních službách. `x-holder-id` header zatím zůstává.

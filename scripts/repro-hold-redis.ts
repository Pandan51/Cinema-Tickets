/**
 * Repro zátěžový test pro race condition na Redis holdu (`hold`).
 *
 * Cíl: DOKÁZAT, že z N souběžných `hold` requestů na TÉŽE sedadlo urve
 * hold právě jeden. Guard, který to jistí, je Redis `SET key val NX PX ttl`:
 * `NX` = "nastav jen když klíč neexistuje", takže první SET vyhraje a zbytek
 * dostane null → 409 "Seat is already held". Očekávaný (správný) výsledek:
 * úspěch přesně 1, zbytek 409, žádná 500.
 *
 * KONTRAST s repro-book.ts:
 *   - book test = JEDEN holder, N requestů (retry storm) → PG guard vybere 1.
 *   - hold test = N RŮZNÝCH holderů (každý svoje x-holder-id) → SET NX vybere 1.
 *   Tady je hodnota (holderId) requestů různá schválně: simuluje "N uživatelů
 *   se pere o poslední lístek". Pro výsledek závodu je hodnota lhostejná
 *   (NX řeší jen existenci klíče), ale díky ní víme, KTERÝ holder vyhrál.
 *
 * Pozn.: `hold` před SET NX ještě čte stav sedadla z Postgresu
 * (getSeatOrFail + kontrola Available), takže je to smíšený závod DB read +
 * Redis SET. Invariant zůstává stejný: projde právě jeden.
 *
 * Spuštění:
 *   1) docker compose up -d        # Postgres + Redis
 *   2) npm run seed                # vypíše "Hot seat A1" <id>
 *   3) npm run start:dev           # app na :3000
 *   4) npm run repro:hold-redis -- <eventSeatId> [concurrency]
 *
 * Pozn.: sedadlo se dá "spálit" jen jednou (po výhře je held v Redisu).
 * Pro opakované měření uvolni hold (release) nebo pusť znovu `npm run seed`.
 */

// --- Parametry z CLI / env -------------------------------------------------

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
const seatId = process.argv[2] ?? process.env.SEAT_ID;
const concurrency = Number(process.argv[3] ?? process.env.CONCURRENCY ?? 20);
const holderPrefix = process.env.HOLDER_PREFIX ?? 'holder';

if (!seatId) {
  console.error(
    'Chybí EventSeat id.\n' +
      'Použití: npm run repro:hold-redis -- <eventSeatId> [concurrency]\n' +
      '(id vypíše `npm run seed` jako "Hot seat A1")',
  );
  process.exit(1);
}

// --- Jeden request ---------------------------------------------------------

interface Attempt {
  status: number; // HTTP status, nebo 0 když request vůbec spadl (síť)
  body: string; // zkrácené tělo pro náhled
  ms: number; // doba trvání requestu v milisekundách
  holderId: string; // který "uživatel" tenhle request vyslal
}

// Hold přes Redis: POST .../hold, vlastníka neseme v x-holder-id.
// Každý request má JINÝ holderId → simulace různých uživatelů.
async function attemptHold(
  targetSeatId: string,
  holderId: string,
): Promise<Attempt> {
  const start = performance.now();
  try {
    const res = await fetch(
      `${baseUrl}/inventory/event-seats/${targetSeatId}/hold`,
      { method: 'POST', headers: { 'x-holder-id': holderId } },
    );
    const body = await res.text();
    return {
      status: res.status,
      body: body.slice(0, 160),
      ms: performance.now() - start,
      holderId,
    };
  } catch (err) {
    return {
      status: 0,
      body: err instanceof Error ? err.message : String(err),
      ms: performance.now() - start,
      holderId,
    };
  }
}

// --- Statistiky ------------------------------------------------------------

const fmt = (n: number) => `${n.toFixed(1)} ms`;

function printStatusBreakdown(attempts: Attempt[]): void {
  const byStatus = new Map<number, number>();
  for (const a of attempts) {
    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
  }
  console.log('📊 Výsledky podle HTTP statusu:');
  for (const [status, count] of [...byStatus.entries()].sort()) {
    const label =
      status === 201
        ? 'hold uspěl'
        : status === 409
          ? 'konflikt (čekané)'
          : status === 0
            ? 'request spadl (běží app?)'
            : 'jiné';
    console.log(`   ${status}: ${count}×  — ${label}`);
  }
}

function printLatency(attempts: Attempt[]): void {
  const durations = attempts.map((a) => a.ms).sort((x, y) => x - y);
  const sum = durations.reduce((acc, d) => acc + d, 0);
  const pct = (p: number) =>
    durations[
      Math.min(durations.length - 1, Math.floor((p / 100) * durations.length))
    ];
  console.log(
    `   min ${fmt(durations[0])} | p50 ${fmt(pct(50))} | p95 ${fmt(pct(95))} | ` +
      `max ${fmt(durations[durations.length - 1])} | avg ${fmt(sum / durations.length)}`,
  );
}

// --- Hlavní běh ------------------------------------------------------------

async function main(): Promise<void> {
  console.log(
    `\n🏁 Souběžný hold test na seat ${seatId}\n` +
      `   ${concurrency} různých holderů se pere o hold\n` +
      `   cíl: ${baseUrl}\n`,
  );

  // Jádro testu: Promise.all NEČEKÁ mezi requesty — všechny vyletí najednou,
  // takže co nejvíc jich stihne dorazit k SET NX ve stejný okamžik. Tím
  // maximalizujeme překryv a dáváme závodu reálnou šanci se projevit.
  const wallStart = performance.now();
  const attempts = await Promise.all(
    Array.from({ length: concurrency }, (_, i) =>
      attemptHold(seatId!, `${holderPrefix}-${i}`),
    ),
  );
  const wallMs = performance.now() - wallStart;

  const byStatus = new Map<number, number>();
  for (const a of attempts) {
    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
  }
  const success = byStatus.get(201) ?? 0; // Nest POST → 201 Created při úspěchu
  const conflict = byStatus.get(409) ?? 0; // čekaná "prohra" v závodě
  const other = concurrency - success - conflict;

  printStatusBreakdown(attempts);

  // Který holder urval hold? (vítěz = ten jediný s 201)
  const winners = attempts
    .filter((a) => a.status === 201)
    .map((a) => a.holderId);
  if (winners.length) {
    console.log(`\n🏆 Hold urval: ${winners.join(', ')}`);
  }

  const sampleByStatus = new Map<number, string>();
  for (const a of attempts) {
    if (!sampleByStatus.has(a.status)) sampleByStatus.set(a.status, a.body);
  }
  console.log('\n🔎 Ukázka odpovědí:');
  for (const [status, body] of [...sampleByStatus.entries()].sort()) {
    console.log(`   ${status}: ${body}`);
  }

  console.log('\n⏱️  Latence holdů:');
  printLatency(attempts);
  console.log(`   celkový wall-clock běhu: ${fmt(wallMs)}`);

  // --- Verdikt -------------------------------------------------------------

  console.log('\n──────────────────────────────────────────');
  if (success === 1 && other === 0) {
    console.log(
      `✅ SPRÁVNĚ: hold urval přesně 1 holder, ${conflict}× čistá 409, žádná chyba.`,
    );
  } else if (success > 1) {
    console.log(
      `💥 RACE POTVRZENA: ${success} holderů urvalo TÉŽE sedadlo → ` +
        `SET NX nedrží (nebo se nepoužil NX).`,
    );
  } else if (success === 0) {
    console.log(
      `⚠️  Nikdo neurval hold. Sedadlo už nejspíš není 'Available' (drží se / ` +
        `je Booked) — uvolni hold nebo pusť znovu \`npm run seed\`.`,
    );
  } else {
    console.log(
      `⚠️  Nečekaný výsledek (${other}× jiný status). Mrkni na ukázky výše.`,
    );
  }
  console.log('──────────────────────────────────────────\n');
}

main().catch((err) => {
  console.error('❌ Repro selhal:', err);
  process.exit(1);
});

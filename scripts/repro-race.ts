/**
 * Repro zátěžový test pro race condition na holdu sedadla.
 *
 * Cíl: DOKÁZAT, že naivní `InventoryService.hold()` (přes `update()` bez
 * guardu) pustí víc než jeden souběžný request na TÉŽE sedadlo. Očekávaný
 * (rozbitý) výsledek: úspěchů > 1 → dvojitá rezervace.
 *
 * Až přepneme hold na optimistic locking (`save()` + @VersionColumn), stejný
 * skript má ukázat: úspěch přesně 1, zbytek čistá 409, žádná 500 / deadlock.
 *
 * Spuštění:
 *   1) docker compose up -d        # Postgres
 *   2) npm run seed                # vypíše "Hot seat A1" EventSeat id
 *   3) npm run start:dev           # app na :3000
 *   4) npm run repro:race -- <eventSeatId> [concurrency] [strategy]
 *
 * strategy = optimistic (default) | pessimistic — přepíná cílový endpoint,
 * ať jde obě lockovací strategie porovnat na stejném zátěžovém profilu.
 *
 * Pozn.: každé sedadlo se dá "spálit" jen jednou (po prvním úspěchu je held).
 * Pro opakované měření pusť znovu `npm run seed` a vezmi nové id.
 */

// --- Parametry z CLI / env -------------------------------------------------

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
const seatId = process.argv[2] ?? process.env.SEAT_ID;
const concurrency = Number(process.argv[3] ?? process.env.CONCURRENCY ?? 20);
const strategy = (
  process.argv[4] ??
  process.env.STRATEGY ??
  'optimistic'
).toLowerCase();

// Strategie → koncovka endpointu. Kontrakt (POST, 201/409) je stejný.
const endpointByStrategy: Record<string, string> = {
  optimistic: 'hold',
  pessimistic: 'hold-pessimistic',
};

if (!seatId) {
  console.error(
    'Chybí EventSeat id.\n' +
      'Použití: npm run repro:race -- <eventSeatId> [concurrency] [strategy]\n' +
      '(id vypíše `npm run seed` jako "Hot seat A1")',
  );
  process.exit(1);
}

const endpoint = endpointByStrategy[strategy];
if (!endpoint) {
  console.error(
    `Neznámá strategie "${strategy}". Použij: optimistic | pessimistic`,
  );
  process.exit(1);
}

// --- Jeden request ---------------------------------------------------------

interface Attempt {
  status: number; // HTTP status, nebo 0 když request vůbec spadl (síť)
  body: string; // zkrácené tělo pro náhled
  ms: number; // doba trvání requestu v milisekundách
}

async function attemptHold(): Promise<Attempt> {
  const start = performance.now();
  try {
    const res = await fetch(
      `${baseUrl}/inventory/event-seats/${seatId}/${endpoint}`,
      { method: 'POST' },
    );
    const body = await res.text();
    return {
      status: res.status,
      body: body.slice(0, 120),
      ms: performance.now() - start,
    };
  } catch (err) {
    // Např. app neběží / connection reset. Odlišíme od HTTP chyby.
    return {
      status: 0,
      body: err instanceof Error ? err.message : String(err),
      ms: performance.now() - start,
    };
  }
}

// --- Hlavní běh ------------------------------------------------------------

async function main(): Promise<void> {
  console.log(
    `\n🏁 Vypaluju ${concurrency} souběžných holdů na seat ${seatId}\n` +
      `   strategie: ${strategy}  (POST .../${endpoint})\n` +
      `   cíl: ${baseUrl}\n`,
  );

  // Jádro testu: Promise.all NEČEKÁ mezi requesty — všechny vyletí najednou,
  // takže co nejvíc z nich stihne přečíst stav 'available' DŘÍV, než ho první
  // zápis stačí změnit. Tím uměle roztáhneme to TOCTOU okno.
  const wallStart = performance.now();
  const attempts = await Promise.all(
    Array.from({ length: concurrency }, () => attemptHold()),
  );
  const wallMs = performance.now() - wallStart;

  // --- Vyhodnocení ---------------------------------------------------------

  const byStatus = new Map<number, number>();
  for (const a of attempts) {
    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
  }

  const success = byStatus.get(201) ?? 0; // Nest POST → 201 Created při úspěchu
  const conflict = byStatus.get(409) ?? 0; // čekaná "prohra" v závodě
  const other = concurrency - success - conflict;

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

  // Ukázka jednoho těla pro každý status (ať vidíš, co API vrací).
  const sampleByStatus = new Map<number, string>();
  for (const a of attempts) {
    if (!sampleByStatus.has(a.status)) sampleByStatus.set(a.status, a.body);
  }
  console.log('\n🔎 Ukázka odpovědí:');
  for (const [status, body] of [...sampleByStatus.entries()].sort()) {
    console.log(`   ${status}: ${body}`);
  }

  // --- Latence -------------------------------------------------------------
  // Tady je vidět rozdíl strategií: optimistic = poražení selžou HNED (nízké
  // max), pessimistic = poražení ČEKAJÍ ve frontě na zámek (max roste s N).
  const durations = attempts.map((a) => a.ms).sort((x, y) => x - y);
  const sum = durations.reduce((acc, d) => acc + d, 0);
  const pct = (p: number) =>
    durations[Math.min(durations.length - 1, Math.floor((p / 100) * durations.length))];
  const fmt = (n: number) => `${n.toFixed(1)} ms`;

  console.log('\n⏱️  Latence requestů:');
  console.log(`   min:  ${fmt(durations[0])}`);
  console.log(`   p50:  ${fmt(pct(50))}`);
  console.log(`   p95:  ${fmt(pct(95))}`);
  console.log(`   max:  ${fmt(durations[durations.length - 1])}`);
  console.log(`   avg:  ${fmt(sum / durations.length)}`);
  console.log(`   celkový wall-clock běhu: ${fmt(wallMs)}`);

  // --- Verdikt -------------------------------------------------------------

  console.log('\n──────────────────────────────────────────');
  if (success === 1 && other === 0) {
    console.log(
      `✅ SPRÁVNĚ: uspěl přesně 1 request, ${conflict}× čistá 409, žádná chyba.`,
    );
  } else if (success > 1) {
    console.log(
      `💥 RACE POTVRZENA: ${success} requestů "uspělo" na TÉŽE sedadlo → ` +
        `dvojitá rezervace. Přesně tenhle bug opravíme optimistic lockingem.`,
    );
  } else if (success === 0) {
    console.log(
      `⚠️  Nikdo neuspěl. Sedadlo už nejspíš není 'available' — pusť znovu ` +
        `\`npm run seed\` a vezmi nové id.`,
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

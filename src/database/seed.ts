import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { Hall } from '../catalog/entities/hall.entity';
import { Seat } from '../catalog/entities/seat.entity';
import { Event } from '../catalog/entities/event.entity';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';
import { z } from 'zod';
import { parseArgs } from 'node:util';

const SeedArgs = z.object({
  halls: z.coerce.number().int().positive().default(3),
  events: z.coerce.number().int().positive().default(6),
});

type SeedArgs = z.infer<typeof SeedArgs>;

/**
 * Deterministické UUID (styl v5) z lidsky čitelného jména. Stejné jméno →
 * vždy stejné UUID, napříč spuštěními seedu.
 *
 * PROČ: PK jsou @PrimaryGeneratedColumn('uuid'), takže defaultně by seed při
 * každém běhu (po TRUNCATE) vygeneroval NOVÁ náhodná id. Hot seat A1 i probe
 * sedadla by tak měnila id → uložené příkazy pro zátěžový test i slow-work
 * scope (HOLD_WORK_SEAT_ID, přibitý na konkrétní id při startu appky) by po
 * re-seedu přestaly sedět. Deterministická id tuhle třecí plochu odstraní:
 * nastavíš je jednou a přežijí libovolný počet re-seedů.
 *
 * Implementačně je to přesně UUIDv5 (SHA-1 nad namespace + jméno, doplněné
 * bity verze/varianty) — jen bez extra závislosti, přes vestavěné `crypto`.
 */
const SEED_NAMESPACE = Buffer.from('a1b2c3d4e5f647008899aabbccddeeff', 'hex');

function stableUuid(name: string): string {
  const bytes = createHash('sha1')
    .update(SEED_NAMESPACE)
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // verze 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // varianta RFC 4122
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Rozložení sálu podle jeho pořadí — kolik řad a kolik sedadel v řadě.
 *
 * PROČ index 0 zvlášť: Kino 1 musí zůstat 5×10, protože v něm žije hot seat A1
 * a probe sedadla B1/C1/D1. Na jejich id stojí zátěžové skripty Fáze 1 a 2 —
 * kdyby se sál zmenšil, probes na indexech 10/20/30 přestanou existovat.
 *
 * PROČ jsou ostatní sály JINAK velké (a ne jen menší): až přibude nested
 * `HallModel.seats` (krok 2b), bude DataLoader vracet sedadla po skupinách a
 * rozřazovat je zpět k rodičům. Různě velké skupiny (50/10/10) prozradí špatné
 * rozřazení okamžitě; při stejné velikosti by prohozené pořadí nebylo poznat.
 */
function layoutFor(hallIndex: number): { rows: string[]; perRow: number } {
  return hallIndex === 0
    ? { rows: ['A', 'B', 'C', 'D', 'E'], perRow: 10 }
    : { rows: ['A', 'B'], perRow: 5 };
}

function parseSeedArgs(): SeedArgs {
  const { values } = parseArgs({
    options: {
      halls: { type: 'string' },
      events: { type: 'string' },
    },
  });

  const parsed = SeedArgs.safeParse(values); // values = { halls: '3', events: '6' }
  if (!parsed.success) {
    console.error('❌ Neplatné argumenty seedu:');
    console.error(z.prettifyError(parsed.error));
    console.error('   Použití: npm run seed -- --halls <n> --events <n>');
    process.exit(1);
  }
  return parsed.data;
}

/**
 * Seeder. Nest nemá `artisan db:seed`, takže si nabootujeme "application
 * context" — DI kontejner + TypeORM připojení, ale BEZ HTTP serveru
 * (createApplicationContext místo NestFactory.create). Pak si vytáhneme
 * DataSource a naplníme data v jedné transakci.
 *
 * Spuštění:  npm run seed -- --halls [hallCount] --events [eventCount]
 *
 */
async function seed(): Promise<void> {
  const { halls: hallCount, events: eventCount } = parseSeedArgs();

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const dataSource = app.get(DataSource);

  await dataSource.transaction(async (manager) => {
    // Idempotence: smažeme staré řádky. TRUNCATE ... CASCADE respektuje FK
    // a je rychlejší než DELETE. RESTART IDENTITY je tu spíš pro pořádek
    // (klíče máme UUID). Díky tomu je seeder opakovaně spustitelný.
    await manager.query(
      'TRUNCATE TABLE event_seat, event, seat, hall RESTART IDENTITY CASCADE',
    );

    // 1) Sály. Jméno „Kino 1" zůstává na indexu 0 → jeho stableUuid se nemění,
    //    takže dnešní id sálu i jeho sedadel přežijí tuhle změnu.

    const halls = await manager.getRepository(Hall).save(
      Array.from({ length: hallCount }, (_, i) =>
        manager.getRepository(Hall).create({
          id: stableUuid(`hall:Kino ${i + 1}`),
          name: `Kino ${i + 1}`,
        }),
      ),
    );

    // 2) Sedadla per sál. Držíme je rozdělené podle sálu (ne jedno ploché pole),
    //    protože event materializuje EventSeaty jen ze sedadel SVÉHO sálu.
    //    Jméno sálu musí být v stableUuid — jinak by A1 v Kině 1 a A1 v Kině 2
    //    dostala stejné id a kolidovala na PK.
    const seatsByHall: Seat[][] = halls.map((hall, hallIndex) => {
      const { rows, perRow } = layoutFor(hallIndex);
      return rows.flatMap((rowLabel) =>
        Array.from({ length: perRow }, (_, n) =>
          manager.getRepository(Seat).create({
            id: stableUuid(`seat:${hall.name}:${rowLabel}${n + 1}`),
            hall,
            rowLabel,
            number: n + 1,
          }),
        ),
      );
    });
    await manager.getRepository(Seat).save(seatsByHall.flat());

    // 3) Eventy. Event 0 je Duna v Kině 1 a jeho seed jméno se NESMÍ měnit —
    //    od jeho id se odvozují id EventSeatů, na kterých stojí hot seat a
    //    probes pro repro skripty Fáze 1 a 2. Zbytek se rozdá po sálech
    //    round-robin, takže při events > halls se sály opakují (o to jde:
    //    opakovaný sál odhalí v query logu chybějící cache, ne jen N+1).
    const eventArr: Event[] = [];
    const event = manager.getRepository(Event).create({
      id: stableUuid('event:Duna 3:2026-08-01T19:00:00Z'),
      title: 'Premiéra: Duna 3',
      startsAt: new Date('2026-08-01T19:00:00Z'),
      hall: halls[0],
    });
    eventArr.push(event);

    for (let i = 1; i < eventCount; i++) {
      const event = manager.getRepository(Event).create({
        id: stableUuid(`event:film ${i + 1}`),
        title: `Premiéra: Untitled film ${i + 1}`,
        startsAt: new Date('2026-08-01T19:00:00Z'),
        hall: halls[i % hallCount],
      });
      eventArr.push(event);
    }
    await manager.save(eventArr);

    // 4) Materializace EventSeat — pro každé sedadlo řádek stavu (available).
    //    Tohle je ten join Seat×Event, na kterém pak řešíme race condition.
    //    Bereme sedadla SÁLU TOHOTO EVENTU, ne všechna existující.
    const eventSeatsByEvent: EventSeat[][] = [];
    for (let i = 0; i < eventCount; i++) {
      const ev = eventArr[i];
      const rows = seatsByHall[i % hallCount].map((seat) =>
        manager.getRepository(EventSeat).create({
          id: stableUuid(`eventseat:${ev.id}:${seat.id}`),
          event: ev,
          seat: seat,
          state: SeatState.Available,
        }),
      );
      await manager.getRepository(EventSeat).save(rows);
      eventSeatsByEvent.push(rows);
    }

    // Hot seat a probes patří EVENTU 0 (Kino 1, 50 sedadel A1…E10).
    const hot = eventSeatsByEvent[0];
    const hotSeat = hot[0];
    const probeSeats = [hot[10], hot[20], hot[30]];
    console.log('✅ Seed hotovo');
    console.log(
      `   Halls: ${halls.map((h, i) => `${h.name} (${seatsByHall[i].length} sedadel)`).join(', ')}`,
    );
    console.log(`   Events: ${eventArr.length}`);
    console.log(`   Event 0: ${event.id} (${event.title})`);
    console.log(`   EventSeats: ${eventSeatsByEvent.flat().length}`);
    console.log(
      `   👉 Hot seat A1 (EventSeat id pro load test): ${hotSeat.id}`,
    );
    console.log(
      `   🔬 Probe seats B1,C1,D1 (pro slow-work experiment): ` +
        probeSeats.map((s) => s.id).join(','),
    );
    console.log(
      `   ℹ️  Tato id jsou DETERMINISTICKÁ — přežijí re-seed, můžeš si je ` +
        `napevno uložit do příkazů i HOLD_WORK_SEAT_ID.`,
    );
  });

  await app.close();
}

seed().catch((err) => {
  console.error('❌ Seed selhal:', err);
  process.exit(1);
});

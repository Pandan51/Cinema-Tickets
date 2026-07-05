import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { Hall } from '../catalog/entities/hall.entity';
import { Seat } from '../catalog/entities/seat.entity';
import { Event } from '../catalog/entities/event.entity';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';

/**
 * Seeder. Nest nemá `artisan db:seed`, takže si nabootujeme "application
 * context" — DI kontejner + TypeORM připojení, ale BEZ HTTP serveru
 * (createApplicationContext místo NestFactory.create). Pak si vytáhneme
 * DataSource a naplníme data v jedné transakci.
 *
 * Spuštění:  npm run seed
 */
async function seed(): Promise<void> {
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

    // 1) Sál
    const hall = await manager.getRepository(Hall).save(
      manager.getRepository(Hall).create({ name: 'Kino 1' }),
    );

    // 2) Sedadla: řady A–E, 1–10 → 50 fyzických sedadel
    const rowLabels = ['A', 'B', 'C', 'D', 'E'];
    const seatsPerRow = 10;
    const seats = rowLabels.flatMap((rowLabel) =>
      Array.from({ length: seatsPerRow }, (_, i) =>
        manager.getRepository(Seat).create({ hall, rowLabel, number: i + 1 }),
      ),
    );
    await manager.getRepository(Seat).save(seats);

    // 3) Event v tomto sále
    const event = await manager.getRepository(Event).save(
      manager.getRepository(Event).create({
        title: 'Premiéra: Duna 3',
        startsAt: new Date('2026-08-01T19:00:00Z'),
        hall,
      }),
    );

    // 4) Materializace EventSeat — pro každé sedadlo řádek stavu (available).
    //    Tohle je ten join Seat×Event, na kterém pak řešíme race condition.
    const eventSeats = seats.map((seat) =>
      manager.getRepository(EventSeat).create({
        event,
        seat,
        state: SeatState.Available,
      }),
    );
    await manager.getRepository(EventSeat).save(eventSeats);

    // Vytiskneme "horké" sedadlo A1 pro pozdější zátěžový test.
    const hotSeat = eventSeats[0];
    // A "probe" sedadla na jiných řadách (B1, C1, D1) pro slow-work experiment:
    // měří se latence requestů na JINÁ sedadla během zátěže na hot seatu.
    // Řady mají po 10 sedadlech → B1=index 10, C1=20, D1=30.
    const probeSeats = [eventSeats[10], eventSeats[20], eventSeats[30]];
    console.log('✅ Seed hotovo');
    console.log(`   Hall:  ${hall.id} (${hall.name})`);
    console.log(`   Event: ${event.id} (${event.title})`);
    console.log(`   EventSeats: ${eventSeats.length}`);
    console.log(`   👉 Hot seat A1 (EventSeat id pro load test): ${hotSeat.id}`);
    console.log(
      `   🔬 Probe seats B1,C1,D1 (pro slow-work experiment): ` +
        probeSeats.map((s) => s.id).join(','),
    );
  });

  await app.close();
}

seed().catch((err) => {
  console.error('❌ Seed selhal:', err);
  process.exit(1);
});

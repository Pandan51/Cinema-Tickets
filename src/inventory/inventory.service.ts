import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(EventSeat)
    private readonly eventSeats: Repository<EventSeat>,
  ) {}

  /**
   * ⚠️ NAIVNÍ verze — SCHVÁLNĚ ROZBITÁ (TOCTOU race).
   *
   * Mezi čtením stavu (check) a zápisem (use) je časové okno. Dva souběžné
   * requesty oba přečtou 'available', oba projdou kontrolou a oba zapíšou
   * 'held' → dvojitá rezervace.
   *
   * Pozn.: zápis dělám přes update() bez guardu záměrně. Kdybych použil
   * save(), @VersionColumn na EventSeat by závod automaticky uhlídal a chybu
   * bychom neuviděli. To si ukážeme jako opravu v dalším kroku.
   */
  async hold(eventSeatId: string): Promise<EventSeat> {
    const seat = await this.eventSeats.findOne({
      where: { id: eventSeatId },
    });

    if (!seat) {
      throw new NotFoundException(`EventSeat ${eventSeatId} not found`);
    }
    if (seat.state !== SeatState.Available) {
      throw new ConflictException(
        `Seat is not available (state=${seat.state})`,
      );
    }

    // --- okno pro race condition je přesně tady, mezi check a use ---
    await this.eventSeats.update(eventSeatId, { state: SeatState.Held });

    seat.state = SeatState.Held;
    return seat;
  }
}

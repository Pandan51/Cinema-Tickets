import {
  Entity,
  Column,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  VersionColumn,
} from 'typeorm';
import { Event } from './event.entity';
import { Seat } from './seat.entity';

/** Stav sedadla v kontextu jednoho eventu. */
export enum SeatState {
  Available = 'available',
  Held = 'held',
  Booked = 'booked',
}

/**
 * Association entita spojující Seat × Event (M:N materializovaná, protože
 * nese data). TADY se řeší race condition — o jeden konkrétní řádek se
 * perou souběžné requesty.
 */
@Entity()
@Unique(['event', 'seat']) // jedno sedadlo = max jeden řádek na daný event
export class EventSeat {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @ManyToOne(() => Event, { onDelete: 'CASCADE', nullable: false })
  event!: Event;

  @ManyToOne(() => Seat, { onDelete: 'CASCADE', nullable: false })
  seat!: Seat;

  @Column({ type: 'enum', enum: SeatState, default: SeatState.Available })
  state!: SeatState;

  /**
   * Jádro optimistic lockingu. TypeORM tento sloupec sám inkrementuje při
   * každém UPDATE. Když ho při save() aktualizujeme a verze v DB se mezitím
   * změnila (jiný request byl rychlejší), TypeORM hodí
   * OptimisticLockVersionMismatchError → víme, že jsme prohráli závod.
   */
  @VersionColumn()
  version!: number;
}

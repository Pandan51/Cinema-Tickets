import {
  Entity,
  Column,
  ManyToOne,
  PrimaryGeneratedColumn,
  JoinColumn,
} from 'typeorm';
import { Hall } from './hall.entity';

/** Konkrétní představení v konkrétním čase a sále. */
@Entity()
export class Event {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  title!: string;

  // timestamptz → ukládá se v UTC, nezávislé na časové zóně serveru
  @Column({ type: 'timestamptz' })
  startsAt!: Date;

  @Column()
  hallId!: string;

  // RESTRICT → nedovolí smazat sál, dokud na něj visí eventy
  @ManyToOne(() => Hall, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'hallId' })
  hall!: Hall;
}

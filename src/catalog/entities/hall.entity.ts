import { Entity, Column, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { Seat } from './seat.entity';

/** Fyzický sál — kino, koncertní hala. Drží svá sedadla. */
@Entity()
export class Hall {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column()
  name!: string;

  @OneToMany(() => Seat, (seat) => seat.hall)
  seats!: Seat[];
}

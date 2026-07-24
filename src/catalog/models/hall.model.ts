import { Field, ID, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class HallModel {
  @Field(() => ID)
  id: string;

  @Field()
  name: string;
}

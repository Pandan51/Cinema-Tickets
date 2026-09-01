import { Resolver, Query, Args, ID, Parent, Context } from '@nestjs/graphql';
import { EventModel } from './models/event.model';
import { CatalogService } from './catalog.service';
import { ResolveField } from '@nestjs/graphql';
import { HallModel } from './models/hall.model';
import type { GqlContext } from './catalog.loaders';

@Resolver(() => EventModel)
export class CatalogResolver {
  constructor(private readonly catalogService: CatalogService) {}

  @Query(() => [EventModel])
  events(): Promise<EventModel[]> {
    return this.catalogService.findEvents();
  }

  @Query(() => EventModel, { nullable: true })
  event(
    @Args('id', { type: () => ID }) id: string,
  ): Promise<EventModel | null> {
    return this.catalogService.findEventById(id);
  }

  @ResolveField('hall', () => HallModel)
  hall(
    @Parent() event: EventModel,
    @Context() ctx: GqlContext,
  ): Promise<HallModel> {
    // Nefiltruje dotaz hned — jen zaregistruje hallId. Všechna volání v rámci
    // jednoho ticku se sbatchují do jediného `id IN (...)` (viz catalog.loaders).
    return ctx.loaders.hall.load(event.hallId);
  }
}

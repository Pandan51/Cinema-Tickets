import DataLoader from 'dataloader';
import { CatalogService } from './catalog.service';
import { HallModel } from './models/hall.model';

// Sada per-request DataLoaderů. Vyrábí se ČERSTVÁ na každý request
// (viz context factory v app.module) — cache nesmí přežít request, jinak
// bys servíroval zastaralá data napříč uživateli.
export interface CatalogLoaders {
  hall: DataLoader<string, HallModel>;
}

// Tvar GraphQL contextu, jak ho vidí resolvery přes @Context().
export interface GqlContext {
  loaders: CatalogLoaders;
}

export function createCatalogLoaders(
  catalog: CatalogService,
): CatalogLoaders {
  return {
    // batchFn dostane všechny hallId nasbírané během jednoho ticku event loopu.
    // DataLoader klíče DEDUPLIKUJE, takže tady je každé id max jednou.
    hall: new DataLoader<string, HallModel>(async (hallIds) => {
      const halls = await catalog.findHallsByIds(hallIds);
      const byId = new Map(halls.map((hall) => [hall.id, hall]));

      // Kontrakt DataLoaderu: vrácené pole MUSÍ mít stejnou délku a pořadí
      // jako `hallIds`. DB `IN (...)` vrací řádky v libovolném pořadí a chybějící
      // vynechá → přemapujeme přes id a chybějící nahradíme Errorem (propadne
      // jen do toho jednoho pole, ostatní se vyřeší normálně).
      return hallIds.map(
        (id) => byId.get(id) ?? new Error(`Hall ${id} not found`),
      );
    }),
  };
}

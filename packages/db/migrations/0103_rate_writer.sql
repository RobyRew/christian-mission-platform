-- Who writes an exchange rate (docs/slices/P3-03.md, choice 1; docs/slices/P1-23.md, section 5).
--
-- What was at fault: `fx_rate_writer()` (0052_exchange_rates.sql) took a context made for `expenses.review` as one that
-- holds it. The context of somebody who holds it only for what a Treasurer entered, or not at all, is made for the
-- permission too and reaches no place (`plainContext`, packages/core/src/access/authorize.ts): with the guard of the
-- route left out, the post of a Director wrote a rate of the whole organisation.
--
-- What changes: a context made for `expenses.review` counts where it reaches a season, a region or a team. Each of the
-- three is empty under a condition (0007_access.sql), so a way with one is refused as before. Nobody is let in by it.

create or replace function fx_rate_writer() returns boolean
language sql stable
as $$
  select coalesce(public.ctx_has('expenses.review'), false)
      or coalesce(
           public.ctx_for('expenses.review')
             and cardinality(public.ctx_seasons() || public.ctx_regions() || public.ctx_teams()) > 0,
           false
         )
$$;

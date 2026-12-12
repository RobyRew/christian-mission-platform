-- The counter of the donate action (docs/slices/P1-10.md, part 2; docs/plan/04-security-privacy.md §4, point
-- 5): how often it was used, by day, country and the host the visitor came from. No row holds an address, a
-- time of day or anything else about a visitor.

create table stat_counter (
  day date not null,
  kind text not null check (kind in ('donate')),
  -- ISO 3166-1 alpha-2; ZZ where the country is not known.
  country text not null check (country ~ '^[A-Z]{2}$'),
  -- The host of the site the visitor came from: empty for none, `other` past the bound below.
  referrer text not null check (length(referrer) <= 253 and referrer ~ '^[a-z0-9.-]*$'),
  count bigint not null default 1 check (count >= 1),
  primary key (day, kind, country, referrer)
);

-- Adds one to the counter of today, in UTC. A day holds at most 200 different hosts of a kind, so that a
-- visitor who invents them cannot grow the table: the next ones are counted together.
create function count_stat(kind text, country text, referrer text) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_variable
declare
  today date := (now() at time zone 'UTC')::date;
  host text := referrer;
begin
  if kind is null or country is null or referrer is null then
    raise exception 'An argument is missing' using errcode = '22023';
  end if;
  if host <> '' and not exists (
       select from public.stat_counter s
        where s.day = today and s.kind = kind and s.referrer = host)
     and (select count(distinct s.referrer) from public.stat_counter s
           where s.day = today and s.kind = kind and s.referrer not in ('', 'other')) >= 200 then
    host := 'other';
  end if;
  insert into public.stat_counter as s (day, kind, country, referrer)
  values (today, kind, country, host)
  on conflict on constraint stat_counter_pkey do update set count = s.count + 1;
end
$$;

revoke execute on function count_stat(text, text, text) from public;
grant execute on function count_stat(text, text, text) to web_ro;

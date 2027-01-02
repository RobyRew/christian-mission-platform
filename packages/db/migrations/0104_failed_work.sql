-- The work that failed, tried again (docs/slices/P1-23.md, section 5, Server; docs/slices/P1-22.md, section 3.9).
--
-- What was at fault: a job that ended dead (0008_queue.sql) stayed so until it was removed. The work of a schedule comes
-- again with its next slot; a job queued once, such as the erasure of a person or the reading of a receipt, did not, and
-- nobody could ask for it. The application queues and looks, and a job belongs to the context that queued it, so the
-- page of the server could not queue such a job a second time either.
--
-- What changes: `retry_jobs(jobs)` puts dead jobs back among those that wait. Which jobs are to be tried again is the
-- page's to say (apps/app/src/components/server/failed.ts). A job keeps its kind, its payload and its actor, so it runs with
-- the rights its actor has when it runs, and the function takes nothing of them from the caller. `app_rw` alone may
-- execute it, under `system.manage` for the organisation; it gives how many jobs wait again.

create function retry_jobs(jobs bigint[]) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  one bigint;
  again integer := 0;
begin
  if not public.ctx_has('system.manage') then
    raise exception 'Whoever keeps the server has failed work tried again' using errcode = '42501';
  end if;
  if cardinality(retry_jobs.jobs) > 1000 then
    raise exception 'A thousand jobs at most are tried again at once' using errcode = '22023';
  end if;
  foreach one in array coalesce(retry_jobs.jobs, '{}') loop
    begin
      update public.job j
         set state = 'pending', attempts = 0, run_at = now(), last_error = null, finished_at = null
       where j.id = one and j.state = 'dead';
      if found then
        again := again + 1;
      end if;
    exception when unique_violation then
      -- A job of the same kind and key waits or runs already (`job_dedupe`): the work is on its way.
      null;
    end;
  end loop;
  return again;
end
$$;

revoke execute on function retry_jobs(bigint[]) from public;
grant execute on function retry_jobs(bigint[]) to app_rw;

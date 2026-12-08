-- Correct default public-schema privileges on the new Re-QC queue tables.
begin;

revoke all on public.arkline_reqc_grade_a_finalizations,
  public.arkline_reqc_grade_a_queue from public, anon, authenticated;

grant select on public.arkline_reqc_grade_a_finalizations,
  public.arkline_reqc_grade_a_queue to authenticated;

commit;

-- A delegated copy edit may remove unsupported claims without a replacement.
--
-- The claim minimum (a commercial / informational / transactional post links
-- at least one confirmed or sourced claim) is checked twice: by the drafter's
-- lint in content-approvals, and by social_post_grounding_problems() when the
-- edited post is resubmitted (and again at approval and publishing). Before
-- this migration, a post whose only claims turned out to be unsupported could
-- not lose them: both checks demanded a replacement citation, so the false copy
-- had to stay or an unrelated claim had to be added.
--
-- This allows one narrow case and nothing else:
--   * content-approvals' lint passed except for too_few_claims, and the edit
--     only unlinks claims the post cites (its warning
--     claims_removed_below_minimum, checked again here in SQL: every kept
--     claim was already linked, at least one is removed);
--   * the post is left with no claims at all (an unverified or sourceless
--     claim still blocks, as before);
--   * the post's copy is still exactly the copy of that executed edit. Any
--     later change to the copy ends the allowance, and the minimum applies.
-- Every other grounding, topic, offer, service, creative, brand, destination
-- and publishing check is unchanged. Nothing is approved or published here:
-- the post goes back to review as every delegated edit does.

-- 1. Whether the post's current copy is a removal-only edit's copy.
create or replace function public.social_post_claims_removed(p social_posts) returns boolean
language sql stable security definer set search_path = public as $$
  select
    -- inside the edit's own transaction (content_edit_execute, below)
    (current_setting('compass.claims_removed', true) = p.id::text
     and exists (select 1 from content_edit_receipts r
                  where r.id::text = current_setting('compass.content_edit', true)
                    and r.post_id = p.id and r.client_id = p.client_id and r.status = 'executing'
                    and r.change->>'kind' = 'replace_copy' and r.change->>'copy' = p.copy
                    and r.change->'claim_ids' = '[]'::jsonb))
    -- afterwards: the executed receipt records the allowance
    or exists (select 1 from content_edit_receipts r
                where r.post_id = p.id and r.client_id = p.client_id and r.status = 'executed'
                  and r.change->>'kind' = 'replace_copy' and r.change->>'copy' = p.copy
                  and r.change->'claim_ids' = '[]'::jsonb
                  and r.result->'lint_warnings' @> '[{"code": "claims_removed_below_minimum"}]'::jsonb);
$$;
revoke all on function public.social_post_claims_removed(social_posts) from public, anon, authenticated;

-- 2. The grounding rule: the claim minimum yields only to that allowance.
do $grounding$
declare
  d text := pg_get_functiondef('public.social_post_grounding_problems(public.social_posts)'::regprocedure);
  old_rule constant text := $r$  if p.search_intent <> 'navigational' and v_usable = 0 then$r$;
  new_rule constant text := $r$  if p.search_intent <> 'navigational' and v_usable = 0 and not (v_linked = 0 and social_post_claims_removed(p)) then$r$;
begin
  if (length(d) - length(replace(d, old_rule, ''))) / length(old_rule) <> 1 then
    raise exception 'social_post_grounding_problems: the claim-minimum rule was not found exactly once';
  end if;
  execute replace(d, old_rule, new_rule);
end
$grounding$;

-- 3. The edit: a claims_removed_below_minimum warning is honoured only for a
-- true removal, verified against post_claims before anything changes.
do $execute$
declare
  d text := pg_get_functiondef('public.content_edit_execute(uuid, jsonb)'::regprocedure);
  anchor constant text := $a$    v_old_copy := sp.copy;$a$;
  added constant text := $a$    -- 20261208170000: a removal below the claim minimum must be only a removal.
    if coalesce(p_measured->'warnings', '[]'::jsonb) @> '[{"code": "claims_removed_below_minimum"}]'::jsonb then
      if exists (select 1 from unnest(coalesce(v_claims, '{}')) x
                  where not exists (select 1 from post_claims pc where pc.post_id = sp.id and pc.claim_id = x))
         or not exists (select 1 from post_claims pc where pc.post_id = sp.id and not (pc.claim_id = any (coalesce(v_claims, '{}')))) then
        raise exception 'lint_failed: a claim-removal edit may only unlink claims the post cites' using errcode = '23514';
      end if;
      perform set_config('compass.claims_removed', sp.id::text, true);
    end if;
    v_old_copy := sp.copy;$a$;
begin
  if (length(d) - length(replace(d, anchor, ''))) / length(anchor) <> 1 then
    raise exception 'content_edit_execute: the copy branch anchor was not found exactly once';
  end if;
  execute replace(d, anchor, added);
end
$execute$;

-- 4. Postconditions.
do $verify$
begin
  if position('social_post_claims_removed(p)' in pg_get_functiondef('public.social_post_grounding_problems(public.social_posts)'::regprocedure)) = 0
     or position('compass.claims_removed' in pg_get_functiondef('public.content_edit_execute(uuid, jsonb)'::regprocedure)) = 0 then
    raise exception 'copy_edit_claim_removal: functions not updated';
  end if;
  if has_function_privilege('authenticated', 'public.social_post_claims_removed(public.social_posts)', 'execute')
     or has_function_privilege('anon', 'public.social_post_claims_removed(public.social_posts)', 'execute') then
    raise exception 'copy_edit_claim_removal: social_post_claims_removed is callable by clients';
  end if;
end
$verify$;
